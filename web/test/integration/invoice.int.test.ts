import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { DbContext } from '@/lib/db';
import { errorCode } from '@/lib/repo/sourcing';
import { getDocuments, recordDispatch, recordGrn } from '@/lib/repo/fulfilment';
import { submitInvoice, decideInvoice, requestBankChange, applyBankChange, getInvoiceFile, getReviewDocs, listMatchFindings } from '@/lib/repo/invoice';
import { getBlob } from '@/lib/blob';
import { setEventSink } from '@/lib/events';
import { devExec } from './dev';

// Scenario files come from scenarios/generate.py (scenarios/out/, gitignored). PDFs go through Document
// Intelligence F0 (~20 calls/min): this file makes 3 calls (01, 03, 05).
// Re-runnable without a rebuild: afterAll deletes the invoices and the bank-account row this run created
// (neither is a ledger table), and PO-2026-0155 is created only if missing and topped up to 12 accepted once.
const file = (p: string) => new File([readFileSync(`../scenarios/out/${p}`)], p.split('/').pop()!);
const sfx = randomUUID().slice(0, 8).toUpperCase();
const ctxs = {} as Record<string, DbContext>;
const events: { name: string; props: Record<string, string> }[] = [];
const created: number[] = [];
const ids = {} as Record<string, number>;
let bankRowsAfter = 0;

async function code(p: Promise<unknown>) {
  try { await p; } catch (e) { return errorCode(e); }
  throw new Error('expected the call to fail, but it succeeded');
}
const status = async (id: number) =>
  (await devExec('SELECT status FROM app.invoices WHERE invoice_id = @id', { id })).recordset[0].status;
async function submit(key: string, who: string, path: string, forVendor?: string) {
  const r = await submitInvoice(ctxs[who], file(path), forVendor ? ctxs[forVendor].vendorId! : undefined);
  created.push(r.invoiceId);
  ids[key] = r.invoiceId;
  return { ...r, checks: r.findings.map((f) => f.check) };
}

// Scenario 01 cites PO-2026-0155, which only exists after the live award. On a fresh rebuild it is drawn
// from seq_po like awardRfq does (if the sourcing test draws 0155 first, that one is used: KPP, 16 x 450).
// Then DC + GRN for 12 of 16 through the fulfilment functions.
async function ensurePo0155() {
  const find = async () => (await devExec(`
    SELECT po.po_id, pl.po_line_id, ISNULL((SELECT SUM(qty_accepted) FROM app.grn_lines g WHERE g.po_line_id = pl.po_line_id), 0) AS accepted
    FROM app.purchase_orders po JOIN app.po_lines pl ON pl.po_id = po.po_id
    WHERE po.po_number = 'PO-2026-0155' AND pl.item_code = 'NB-MUG-350W'`)).recordset[0];
  if (!(await find())) {
    await devExec(`
      DECLARE @n INT = NEXT VALUE FOR app.seq_po;
      INSERT app.purchase_orders (po_number, vendor_id, delivery_deadline, payment_terms)
      VALUES ('PO-2026-' + FORMAT(@n, '0000'), @v, '2026-07-23', 'Net 30 days from invoice date');
      INSERT app.po_lines (po_id, item_code, quantity, unit_price) VALUES (SCOPE_IDENTITY(), 'NB-MUG-350W', 16, 450);`,
    { v: ctxs['Imran Qureshi'].vendorId });
  }
  const po = await find();
  if (po.accepted === 0) {
    const dcId = await recordDispatch(ctxs['Imran Qureshi'], po.po_id, {
      dcNumber: `DC-T-${sfx}`, deliveredOn: '2026-07-21', lines: [{ poLineId: po.po_line_id, qty: 12 }] });
    await recordGrn(ctxs['Tariq Mahmood'], po.po_id, { dcId, lines: [{ poLineId: po.po_line_id, received: 12, accepted: 12, rejected: 0 }] });
  } else if (po.accepted !== 12) {
    throw new Error(`PO-2026-0155 has ${po.accepted} accepted (expected 0 or 12): run scripts/db-rebuild.sh`);
  }
}

describe.skipIf(!process.env.INTEGRATION)('invoices: intake, match, decisions, bank changes (integration)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const u of (await devExec('SELECT user_id, display_name, role, department_id, vendor_id FROM app.app_users')).recordset) {
      ctxs[u.display_name] = { role: u.role, userId: u.user_id, departmentId: u.department_id, vendorId: u.vendor_id };
    }
    setEventSink((name, props) => { events.push({ name, props }); });
    await ensurePo0155();
  }, 120_000);

  afterAll(async () => {
    setEventSink(null);
    if (created.length) await devExec(`
      DECLARE @i TABLE (id INT); INSERT @i SELECT CAST(value AS INT) FROM OPENJSON(@ids);
      DELETE d FROM app.discrepancies d JOIN app.match_results m ON m.match_id = d.match_id WHERE m.invoice_id IN (SELECT id FROM @i);
      DELETE app.match_results WHERE invoice_id IN (SELECT id FROM @i);
      DELETE app.approvals     WHERE invoice_id IN (SELECT id FROM @i);
      DELETE app.invoice_files WHERE invoice_id IN (SELECT id FROM @i);
      DELETE app.invoice_lines WHERE invoice_id IN (SELECT id FROM @i);
      DELETE app.invoices      WHERE invoice_id IN (SELECT id FROM @i);`, { ids: JSON.stringify(created) });
    if (bankRowsAfter) await devExec('DELETE app.vendor_bank_accounts WHERE account_id = @a', { a: bankRowsAfter });
  }, 60_000);

  it('01 PDF uploaded by the vendor: held, expected payable 6372.00, IBAN checked via usp_bank_check', async () => {
    const r = await submit('01', 'Imran Qureshi', 'pdf/07_INV-KPP-8831.pdf');
    expect(r.status).toBe('held');
    expect(r.expectedPayable.toFixed(2)).toBe('6372.00');
    expect(r.checks).toEqual(expect.arrayContaining(['qty_over_accepted', 'price_above_po']));
    expect(r.checks).not.toContain('iban_mismatch');
    const row = (await devExec(`
      SELECT i.status, i.source, i.extracted_json, m.expected_payable, m.invoiced, f.blob_uri
      FROM app.invoices i JOIN app.match_results m ON m.invoice_id = i.invoice_id JOIN app.invoice_files f ON f.invoice_id = i.invoice_id
      WHERE i.invoice_id = @id`, { id: r.invoiceId })).recordset[0];
    expect(row).toMatchObject({ status: 'held', source: 'pdf', expected_payable: 6372, invoiced: 8873.6 });
    expect(row.blob_uri).toMatch(/\/invoices\/[0-9a-f]{64}\.pdf$/);
    expect(JSON.parse(row.extracted_json).poNumber).toBe('PO-2026-0155');
  });

  it('01 file and findings: own vendor and Finance only (RLS); review docs carry cell regions', async () => {
    const [imran, nadia, ayesha] = [ctxs['Imran Qureshi'], ctxs['Nadia Iqbal'], ctxs['Ayesha Kamal']];
    expect(await getInvoiceFile(nadia, ids['01'])).toBeNull();
    expect(await getInvoiceFile(ayesha, ids['01'])).toMatchObject({ source: 'pdf', invoice_number: 'INV-KPP-8831' });
    const f = await getInvoiceFile(imran, ids['01']);
    expect(Buffer.from(await (await getBlob(f!.blob_uri)).arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    expect((await listMatchFindings(imran)).filter((d) => d.invoice_id === ids['01']).map((d) => d.check)).toContain('qty_over_accepted');
    expect((await listMatchFindings(nadia)).some((d) => d.invoice_id === ids['01'])).toBe(false);
    const docs = await getReviewDocs(ayesha, ids['01']);
    expect(docs?.extracted?.lines[0].cellRegions?.quantity?.page).toBe(1);
    expect(docs?.tolerancePct).toBe(2);
    const d = await getDocuments(ayesha, { poId: docs!.poId! });
    expect(d?.po.lines[0]).toMatchObject({ itemCode: 'NB-MUG-350W', unitPrice: 450 });
    expect(d?.grns.map((g) => g.lines[0].accepted)).toEqual([12]);
  });

  it('02 XLSX uploaded by Finance on the vendor\'s behalf: auto_approved', async () => {
    const r = await submit('02', 'Ayesha Kamal', 'xlsx/s02_INV-ZG-2207.xlsx', 'Nadia Iqbal');
    expect([r.status, r.findings]).toEqual(['auto_approved', []]);
  });

  it('03 PDF: blocked as a duplicate of the paid INV-ZG-3318, invoice_blocked emitted', async () => {
    const r = await submit('03', 'Nadia Iqbal', 'pdf/s03_INV-ZG-3318.pdf');
    expect(r.status).toBe('blocked');
    expect(r.checks).toContain('duplicate');
    expect(events).toContainEqual({ name: 'invoice_blocked', props: expect.objectContaining({
      invoiceId: String(r.invoiceId), vendorId: String(ctxs['Nadia Iqbal'].vendorId), userId: String(ctxs['Nadia Iqbal'].userId) }) });
  });

  it('04 XLSX: blocked, invoice IBAN differs from the bank record', async () => {
    const r = await submit('04', 'Hina Rehman', 'xlsx/s04_INV-CCS-5120.xlsx');
    expect(r.status).toBe('blocked');
    expect(r.checks).toContain('iban_mismatch');
  });

  it('05 PDF without a PO number: human_review', async () => {
    const r = await submit('05', 'Faisal Noor', 'pdf/s05_INV-AN-0457.pdf');
    expect(r.status).toBe('human_review');
    expect(r.checks).toContain('po_missing');
  });

  it('a file that cannot be read lands in human review, never a crash', async () => {
    const r = await submitInvoice(ctxs['Faisal Noor'], new File([Buffer.from('not a spreadsheet')], `junk-${sfx}.xlsx`));
    created.push(r.invoiceId);
    expect(r.status).toBe('human_review');
    expect(r.findings.map((f) => f.check)).toContain('unreadable');
  });

  it('override of 04: refused without a reason, approved with one, block_overridden emitted', async () => {
    const ayesha = ctxs['Ayesha Kamal'];
    expect(await code(decideInvoice(ayesha, ids['04'], 'override', 'ok'))).toBe('reason');
    expect(await code(decideInvoice(ayesha, ids['04'], 'approve'))).toBe('override_needed');
    expect(await code(decideInvoice(ctxs['Hina Rehman'], ids['04'], 'override', 'vendor approving itself'))).toBe('role');
    expect(await status(ids['04'])).toBe('blocked');
    await decideInvoice(ayesha, ids['04'], 'override', 'Vendor confirmed the new account by phone call');
    expect(await status(ids['04'])).toBe('approved');
    expect(events).toContainEqual({ name: 'block_overridden', props: expect.objectContaining({
      invoiceId: String(ids['04']), userId: String(ayesha.userId), vendorId: String(ctxs['Hina Rehman'].vendorId) }) });
  });

  it('override of the duplicate 03 fails in the database and it stays blocked', async () => {
    expect(await code(decideInvoice(ctxs['Ayesha Kamal'], ids['03'], 'override', 'Vendor says this is a re-sent copy'))).toBe('paid_twice');
    expect(await status(ids['03'])).toBe('blocked');
  });

  it('bank change: vendor requests, only Finance applies, bank_change_applied emitted', async () => {
    const hina = ctxs['Hina Rehman'], ayesha = ctxs['Ayesha Kamal'];
    expect(await code(requestBankChange(hina, 'not an iban', 'Some Bank'))).toBe('iban');
    const requestId = await requestBankChange(hina, 'PK29 SPCB 0000 6600 7788 9911', 'Specimen Commercial Bank, Gulshan Branch');
    expect(await code(applyBankChange(hina, requestId))).toBe('role');
    await applyBankChange(ayesha, requestId);
    const row = (await devExec(`SELECT TOP 1 account_id, iban, changed_by FROM app.vendor_bank_accounts
      WHERE vendor_id = @v ORDER BY valid_from DESC, account_id DESC`, { v: hina.vendorId })).recordset[0];
    bankRowsAfter = row.account_id;
    expect(row).toMatchObject({ iban: 'PK29SPCB0000660077889911', changed_by: ayesha.userId });
    expect(events).toContainEqual({ name: 'bank_change_applied', props: expect.objectContaining({
      requestId: String(requestId), userId: String(ayesha.userId), vendorId: String(hina.vendorId) }) });
    expect(await code(applyBankChange(ayesha, requestId))).toBe('no_request');
  });
});
