// Payables: invoice upload -> extraction -> three-way match -> Finance decision; vendor bank change requests.
// Every call runs as the signed-in role (withRole); who-did-it columns come from SESSION_CONTEXT, not the caller.
import { createHash } from 'node:crypto';
import { withRole, type DbContext } from '@/lib/db';
import { bad, errNo } from '@/lib/repo/sourcing';
import { uploadBlob } from '@/lib/blob';
import { trackSecurityEvent } from '@/lib/events';
import { analyzeInvoicePdf } from '@/lib/intake/pdf';
import { parseInvoiceXlsx } from '@/lib/intake/xlsx';
import type { ExtractedInvoice } from '@/lib/intake/types';
import { matchInvoice, type Finding, type MatchInput, type MatchResult } from '@/lib/match';

const ME = "CAST(SESSION_CONTEXT(N'user_id') AS INT)";
const PAID = "('approved','auto_approved')"; // the statuses ux_invoices_paid_once guards
const STATUS = { auto_approve: 'auto_approved', hold: 'held', block: 'blocked', human_review: 'human_review' } as const;
const WORST: Finding['severity'][] = ['critical', 'review', 'major', 'minor']; // same precedence as the outcome
const CONTENT_TYPE = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

const unreadable = (source: 'pdf' | 'xlsx'): ExtractedInvoice => ({
  source, invoiceNumber: null, invoiceDate: null, poNumber: null, vendorTaxId: null, iban: null, lines: [],
  subtotal: null, taxAmount: null, total: null, minConfidence: null, fieldRegions: {},
});

// Everything matchInvoice needs, read as the uploader's role in one round trip. Quantities are cumulative over
// all GRNs / DCs of the PO; "already invoiced" and duplicates count only invoices that will be paid (PAID).
// The IBAN check is usp_bank_check: a yes/no flag, never the (masked) IBAN itself.
async function loadMatchInput(ctx: DbContext, vendorId: number, inv: ExtractedInvoice) {
  const r = await withRole(ctx, `
    DECLARE @po INT = (SELECT po_id FROM app.purchase_orders WHERE po_number = @po_number);
    SELECT po_id, po_number, vendor_id FROM app.purchase_orders WHERE po_id = @po;
    SELECT pl.item_code, pl.quantity, pl.unit_price, g.accepted, g.received, d.dispatched, i.invoiced, q.awarded
    FROM app.po_lines pl JOIN app.purchase_orders po ON po.po_id = pl.po_id
    OUTER APPLY (SELECT SUM(qty_accepted) AS accepted, SUM(qty_received) AS received FROM app.grn_lines WHERE po_line_id = pl.po_line_id) g
    OUTER APPLY (SELECT SUM(qty_delivered) AS dispatched FROM app.dc_lines WHERE po_line_id = pl.po_line_id) d
    OUTER APPLY (SELECT SUM(il.quantity) AS invoiced FROM app.invoice_lines il JOIN app.invoices iv ON iv.invoice_id = il.invoice_id
                 WHERE iv.po_id = pl.po_id AND il.item_code = pl.item_code AND iv.status IN ${PAID}) i
    OUTER APPLY (SELECT ql.unit_price AS awarded FROM app.awards a JOIN app.quotation_lines ql ON ql.quotation_id = a.quotation_id
                 WHERE a.award_id = po.award_id AND ql.item_code = pl.item_code) q
    WHERE pl.po_id = @po;
    SELECT invoice_number FROM app.invoices WHERE vendor_id = @vendor AND status IN ${PAID} AND invoice_number IS NOT NULL;
    SELECT [key], value FROM app.settings;
    EXEC app.usp_bank_check @vendor_id = @vendor, @iban = @iban;`,
  { po_number: inv.poNumber, vendor: vendorId, iban: inv.iban ?? '' });
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const [[po], lines, dupes, settings, [bank]] = r.recordsets as unknown as any[][];
  const by = (col: string) => Object.fromEntries(lines.filter((l) => l[col] != null).map((l) => [l.item_code, l[col]]));
  const set = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  const awarded = by('awarded');
  return {
    poId: (po?.po_id ?? null) as number | null,
    input: {
      po: po ? { poNumber: po.po_number, vendorId: po.vendor_id, lines: lines.map((l) => ({ itemCode: l.item_code, quantity: l.quantity, unitPrice: l.unit_price })) } : null,
      acceptedQty: by('accepted'), receivedQty: by('received'), dcQty: by('dispatched'), previouslyInvoicedQty: by('invoiced'),
      awardedUnitPrice: Object.keys(awarded).length ? awarded : null,
      existingInvoiceNumbers: dupes.map((d) => d.invoice_number),
      // ponytail: no IBAN read from the invoice = nothing to divert payment to; only the recent-change check applies
      vendorBank: bank ? { ibanMatches: inv.iban ? bank.iban_matches : true, validFrom: bank.valid_from } : null,
      settings: {
        priceTolerancePct: set.price_tolerance_pct, qtyOverbillTolerance: set.qty_overbill_tolerance,
        bankChangeWindowDays: set.bank_change_window_days, minOcrConfidence: set.min_ocr_confidence, salesTaxPct: set.sales_tax_pct,
      },
    } satisfies Omit<MatchInput, 'invoice' | 'vendorId' | 'now'>,
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

// Vendor uploads for itself; Finance may upload on a vendor's behalf ("scan and upload").
// Order: Blob -> extraction -> match -> ONE transaction writing invoice, lines, file, match result, findings.
// Status is set at insert (no role has UPDATE on invoices), so the match runs before the insert.
export async function submitInvoice(ctx: DbContext, file: File, forVendorId?: number) {
  const ext = file.name.toLowerCase().match(/\.(pdf|xlsx)$/)?.[1] as 'pdf' | 'xlsx' | undefined;
  if (!ext || !file.size) throw bad('file_type');
  const vendorId = ctx.role === 'vendor' ? ctx.vendorId : forVendorId; // a vendor is always itself (RLS BLOCK predicate too)
  if (!vendorId) throw bad('vendor');

  const data = Buffer.from(await file.arrayBuffer());
  // content-addressed name: the blob URI carries the file's SHA-256 (invoice_files has no hash column)
  const sha256 = createHash('sha256').update(data).digest('hex');
  const blobUri = await uploadBlob('invoices', `${sha256}.${ext}`, data, CONTENT_TYPE[ext]);

  let inv: ExtractedInvoice;
  try {
    inv = ext === 'pdf' ? await analyzeInvoicePdf(data) : await parseInvoiceXlsx(data);
  } catch (e) {
    // unreadable file or OCR outage/throttle: still stored, and matchInvoice routes it to human review
    console.error('invoice extraction failed', e);
    inv = unreadable(ext);
  }
  if (inv.iban) inv.iban = inv.iban.replace(/\s/g, '').toUpperCase();

  const { poId, input } = await loadMatchInput(ctx, vendorId, inv);
  const m: MatchResult = matchInvoice({ ...input, invoice: inv, vendorId, now: new Date() });
  const status = STATUS[m.outcome];
  // extracted_json is not a masked column, so the IBAN lives only in invoices.iban (masked except for Finance)
  const r = await withRole<{ invoice_id: number }>(ctx, `
    SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @i TABLE (id INT); DECLARE @m TABLE (id INT);
    INSERT app.invoices (invoice_number, vendor_id, po_id, source, invoice_date, subtotal, tax_amount, total, iban, min_confidence,
                         status, extracted_json, uploaded_by)
    OUTPUT inserted.invoice_id INTO @i
    VALUES (LEFT(@number, 50), @vendor, @po, @source, TRY_CONVERT(DATE, @date), @subtotal, @tax, @total, LEFT(@iban, 34), @conf,
            @status, @json, ${ME});
    INSERT app.invoice_lines (invoice_id, item_code, description, quantity, unit_price, confidence)
    SELECT (SELECT id FROM @i), LEFT(item_code, 30), LEFT(description, 400), quantity, unit_price, confidence
    FROM OPENJSON(@lines) WITH (item_code NVARCHAR(MAX) '$.itemCode', description NVARCHAR(MAX) '$.description',
      quantity DECIMAL(18,2) '$.quantity', unit_price DECIMAL(18,2) '$.unitPrice', confidence DECIMAL(5,4) '$.confidence');
    INSERT app.invoice_files (invoice_id, blob_uri) VALUES ((SELECT id FROM @i), @uri);
    INSERT app.match_results (invoice_id, outcome, severity, expected_payable, invoiced, overbilled)
    OUTPUT inserted.match_id INTO @m
    VALUES ((SELECT id FROM @i), @outcome, @severity, @expected, @invoiced, @overbilled);
    INSERT app.discrepancies (match_id, check_type, severity, item_code, expected, actual, message)
    SELECT (SELECT id FROM @m), check_type, severity, LEFT(item_code, 30), LEFT(expected, 100), LEFT(actual, 100), LEFT(message, 500)
    FROM OPENJSON(@findings) WITH (check_type NVARCHAR(40) '$.check', severity NVARCHAR(10) '$.severity', item_code NVARCHAR(MAX) '$.itemCode',
      expected NVARCHAR(MAX) '$.expected', actual NVARCHAR(MAX) '$.actual', message NVARCHAR(MAX) '$.message');
    COMMIT;
    SELECT id AS invoice_id FROM @i;`,
  {
    number: inv.invoiceNumber, vendor: vendorId, po: poId, source: ext, date: inv.invoiceDate,
    subtotal: inv.subtotal, tax: inv.taxAmount, total: inv.total, iban: inv.iban, conf: inv.minConfidence,
    status, json: JSON.stringify({ ...inv, iban: undefined }), lines: JSON.stringify(inv.lines), uri: blobUri,
    outcome: m.outcome, severity: WORST.find((s) => m.findings.some((f) => f.severity === s)) ?? null,
    expected: m.expectedPayable, invoiced: m.invoiced, overbilled: m.overbilled, findings: JSON.stringify(m.findings),
  });
  const invoiceId = r.recordset[0].invoice_id;
  if (status === 'blocked') {
    await trackSecurityEvent('invoice_blocked', {
      userId: ctx.userId, vendorId, invoiceId, invoiceNumber: inv.invoiceNumber,
      checks: m.findings.filter((f) => f.severity === 'critical').map((f) => f.check).join(','),
    });
  }
  return { invoiceId, status, outcome: m.outcome, expectedPayable: m.expectedPayable, invoiced: m.invoiced, findings: m.findings };
}

export type Decision = 'approve' | 'hold' | 'reject' | 'override';

// Finance decision through usp_record_decision. A held/blocked invoice is only approvable by an override, so every
// release of a block carries a reason and a block_overridden event (Sentinel rule 2). Overriding a duplicate of a
// paid invoice fails on ux_invoices_paid_once (2601) and the invoice stays blocked.
export async function decideInvoice(ctx: DbContext, invoiceId: number, decision: Decision, reason?: string) {
  let row: { prior: string; vendor_id: number } | undefined;
  try {
    row = (await withRole<{ prior: string; vendor_id: number }>(ctx, `
      DECLARE @prior NVARCHAR(20), @vendor INT;
      SELECT @prior = status, @vendor = vendor_id FROM app.invoices WHERE invoice_id = @id;
      IF @decision = 'approve' AND @prior IN ('held', 'blocked')
        THROW 50012, 'A held or blocked invoice can only be approved by an override with a reason.', 1;
      EXEC app.usp_record_decision @invoice_id = @id, @decision = @decision, @reason = @reason;
      SELECT @prior AS prior, @vendor AS vendor_id;`,
    { id: invoiceId, decision, reason: reason?.trim() || null })).recordset[0];
  } catch (e) {
    if (errNo(e) === 2601) throw bad('paid_twice');
    throw e;
  }
  if (decision === 'override' && row?.prior === 'blocked') {
    await trackSecurityEvent('block_overridden', { userId: ctx.userId, vendorId: row.vendor_id, invoiceId, reason: reason?.trim() });
  }
}

// ---------- Screens ----------
export type InvoiceRow = {
  invoice_id: number; invoice_number: string | null; vendor_name: string; po_number: string | null; source: string;
  total: number | null; status: string; uploaded_at: Date; outcome: string | null; expected_payable: number | null;
};
// RLS: a vendor gets only its own invoices; Finance gets all.
export async function listInvoices(ctx: DbContext) {
  // ponytail: last 200 only, no paging
  return (await withRole<InvoiceRow>(ctx, `
    SELECT TOP 200 i.invoice_id, i.invoice_number, v.name AS vendor_name, po.po_number, i.source, i.total, i.status, i.uploaded_at,
           m.outcome, m.expected_payable
    FROM app.invoices i JOIN app.vendors v ON v.vendor_id = i.vendor_id
    LEFT JOIN app.purchase_orders po ON po.po_id = i.po_id
    OUTER APPLY (SELECT TOP 1 outcome, expected_payable FROM app.match_results WHERE invoice_id = i.invoice_id ORDER BY match_id DESC) m
    ORDER BY i.invoice_id DESC`)).recordset;
}

type InvoiceHead = {
  invoice_id: number; invoice_number: string | null; vendor_name: string; po_number: string | null; source: string; invoice_date: Date | null;
  subtotal: number | null; tax_amount: number | null; total: number | null; iban: string | null; min_confidence: number | null;
  status: string; uploaded_at: Date; uploaded_by_name: string; blob_uri: string | null;
};
export async function getInvoice(ctx: DbContext, invoiceId: number) {
  const r = await withRole(ctx, `
    SELECT i.invoice_id, i.invoice_number, v.name AS vendor_name, po.po_number, i.source, i.invoice_date, i.subtotal, i.tax_amount,
           i.total, i.iban, i.min_confidence, i.status, i.uploaded_at, u.display_name AS uploaded_by_name, f.blob_uri
    FROM app.invoices i JOIN app.vendors v ON v.vendor_id = i.vendor_id JOIN app.app_users u ON u.user_id = i.uploaded_by
    LEFT JOIN app.purchase_orders po ON po.po_id = i.po_id
    OUTER APPLY (SELECT TOP 1 blob_uri FROM app.invoice_files WHERE invoice_id = i.invoice_id) f
    WHERE i.invoice_id = @id;
    SELECT item_code, description, quantity, unit_price, confidence FROM app.invoice_lines WHERE invoice_id = @id ORDER BY invoice_line_id;
    DECLARE @m INT = (SELECT MAX(match_id) FROM app.match_results WHERE invoice_id = @id);
    SELECT outcome, severity, expected_payable, invoiced, overbilled, run_at FROM app.match_results WHERE match_id = @m;
    SELECT check_type, severity, item_code, expected, actual, message FROM app.discrepancies WHERE match_id = @m ORDER BY discrepancy_id;
    SELECT a.decision, a.reason, a.decided_at, u.display_name FROM app.approvals a JOIN app.app_users u ON u.user_id = a.decided_by
    WHERE a.invoice_id = @id ORDER BY a.approval_id;`, { id: invoiceId });
  const [[head], lines, [match], findings, approvals] = r.recordsets as unknown as [
    InvoiceHead[], { item_code: string | null; description: string | null; quantity: number | null; unit_price: number | null; confidence: number | null }[],
    { outcome: string; severity: string | null; expected_payable: number; invoiced: number; overbilled: number; run_at: Date }[],
    { check_type: string; severity: string; item_code: string | null; expected: string | null; actual: string | null; message: string }[],
    { decision: string; reason: string | null; decided_at: Date; display_name: string }[],
  ];
  return head ? { head, lines, match, findings, approvals } : null;
}

// Match review (Finance): the stored extraction (with DI regions) plus the PO and its GRNs as database rows.
export async function getReviewDocs(ctx: DbContext, invoiceId: number) {
  const r = await withRole(ctx, `
    DECLARE @po INT = (SELECT po_id FROM app.invoices WHERE invoice_id = @id);
    SELECT extracted_json FROM app.invoices WHERE invoice_id = @id;
    SELECT po.po_number, v.name AS vendor_name, po.delivery_deadline, po.payment_terms
    FROM app.purchase_orders po JOIN app.vendors v ON v.vendor_id = po.vendor_id WHERE po.po_id = @po;
    SELECT pl.item_code, it.description, pl.quantity, pl.unit_price
    FROM app.po_lines pl JOIN app.items it ON it.item_code = pl.item_code WHERE pl.po_id = @po ORDER BY pl.po_line_id;
    SELECT g.grn_id, g.grn_number, g.received_on, pl.item_code, it.description, pl.quantity AS ordered, gl.qty_received, gl.qty_accepted, gl.qty_rejected
    FROM app.grns g JOIN app.grn_lines gl ON gl.grn_id = g.grn_id JOIN app.po_lines pl ON pl.po_line_id = gl.po_line_id
    JOIN app.items it ON it.item_code = pl.item_code
    WHERE g.po_id = @po ORDER BY g.grn_id, pl.po_line_id;`, { id: invoiceId });
  const [[inv], [po], poLines, grnLines] = r.recordsets as unknown as [
    { extracted_json: string | null }[], { po_number: string; vendor_name: string; delivery_deadline: Date; payment_terms: string }[],
    { item_code: string; description: string; quantity: number; unit_price: number }[],
    { grn_id: number; grn_number: string; received_on: Date; item_code: string; description: string; ordered: number; qty_received: number; qty_accepted: number; qty_rejected: number }[],
  ];
  if (!inv) return null;
  return { extracted: inv.extracted_json ? (JSON.parse(inv.extracted_json) as ExtractedInvoice) : null, po: po ?? null, poLines, grnLines };
}

// The uploaded file. RLS decides: a vendor finds only its own invoices' files, Finance finds all.
export async function getInvoiceFile(ctx: DbContext, invoiceId: number) {
  return (await withRole<{ blob_uri: string; source: 'pdf' | 'xlsx'; invoice_number: string | null }>(ctx, `
    SELECT TOP 1 f.blob_uri, i.source, i.invoice_number
    FROM app.invoices i JOIN app.invoice_files f ON f.invoice_id = i.invoice_id
    WHERE i.invoice_id = @id ORDER BY f.file_id`, { id: invoiceId })).recordset[0] ?? null;
}

// Latest match's findings per invoice, for the vendor's reasons (RLS: own invoices only). Deliberately no message
// column and no approvals: Finance's wording and decision reasons never reach a vendor.
export async function listMatchFindings(ctx: DbContext) {
  return (await withRole<{ invoice_id: number } & Pick<Finding, 'check' | 'severity' | 'itemCode' | 'expected' | 'actual'>>(ctx, `
    SELECT m.invoice_id, d.check_type AS [check], d.severity, d.item_code AS itemCode, d.expected, d.actual
    FROM app.match_results m JOIN app.discrepancies d ON d.match_id = m.match_id
    WHERE m.match_id IN (SELECT MAX(match_id) FROM app.match_results GROUP BY invoice_id)
    ORDER BY d.discrepancy_id`)).recordset;
}

// ---------- Vendor bank details ----------
// Vendors never edit bank details: they file a request, a Finance user applies it (spec 5.4).
export async function requestBankChange(ctx: DbContext, iban: string, bankName: string) {
  const i = iban.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i) || !bankName.trim()) throw bad('iban');
  const r = await withRole<{ request_id: number }>(ctx, `
    INSERT app.vendor_bank_change_requests (vendor_id, new_iban, new_bank_name)
    OUTPUT inserted.request_id
    VALUES (CAST(SESSION_CONTEXT(N'vendor_id') AS INT), @iban, LEFT(@bank, 100));`, { iban: i, bank: bankName.trim() });
  return r.recordset[0].request_id;
}

export async function applyBankChange(ctx: DbContext, requestId: number) {
  const r = await withRole<{ vendor_id: number }>(ctx, `
    DECLARE @v INT = (SELECT vendor_id FROM app.vendor_bank_change_requests WHERE request_id = @id);
    EXEC app.usp_apply_bank_change @request_id = @id;
    SELECT @v AS vendor_id;`, { id: requestId });
  await trackSecurityEvent('bank_change_applied', { userId: ctx.userId, vendorId: r.recordset[0].vendor_id, requestId });
}

export type BankChangeRow = {
  request_id: number; vendor_name: string; new_iban: string; new_bank_name: string; requested_at: Date; status: string;
  applied_at: Date | null; applied_by_name: string | null; current_iban?: string | null; current_bank?: string | null;
};
// IBANs come back masked unless the role holds UNMASK (Finance). A vendor sees only its own requests and,
// being DENIED vendor_bank_accounts, no current record.
export async function listBankChanges(ctx: DbContext) {
  const vendor = ctx.role === 'vendor';
  return (await withRole<BankChangeRow>(ctx, `
    SELECT TOP 200 r.request_id, v.name AS vendor_name, r.new_iban, r.new_bank_name, r.requested_at, r.status, r.applied_at,
           u.display_name AS applied_by_name ${vendor ? '' : ', cur.iban AS current_iban, cur.bank_name AS current_bank'}
    FROM app.vendor_bank_change_requests r JOIN app.vendors v ON v.vendor_id = r.vendor_id
    LEFT JOIN app.app_users u ON u.user_id = r.applied_by
    ${vendor
      ? "WHERE r.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT)"
      : 'OUTER APPLY (SELECT TOP 1 iban, bank_name FROM app.vendor_bank_accounts b WHERE b.vendor_id = r.vendor_id ORDER BY valid_from DESC, account_id DESC) cur'}
    ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.request_id DESC`)).recordset;
}
