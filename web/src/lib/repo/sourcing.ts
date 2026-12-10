// Sourcing: PR -> RFQ -> sealed quotations -> bid opening -> award -> PO.
// Every call runs as the signed-in role (withRole); who-did-it columns come from SESSION_CONTEXT, not the caller.
import { withRole, type DbContext } from '@/lib/db';
import { rankQuotations, type QuoteForRanking } from '@/lib/award';
import { pktToUtc } from '@/lib/time';
import { trackSecurityEvent } from '@/lib/events';

const ME = "CAST(SESSION_CONTEXT(N'user_id') AS INT)";
export const errNo = (e: unknown): number | undefined =>
  (e as { number?: number })?.number ?? (e as { originalError?: { info?: { number?: number } } })?.originalError?.info?.number;

// Friendly text for errors the screens can hit. Screens get the CODE (in ?error=), never free text,
// so a crafted link can't put arbitrary words on the page.
const MESSAGES = {
  closed: 'Quotation refused: the RFQ has closed, or this is not your invitation.',
  sealed: 'Bids are sealed until the RFQ closing time.',
  not_approved: 'Only an approved requisition can go out to RFQ.',
  role: 'Your role is not allowed to do that.',
  duplicate: 'That has already been done.',
  pr_lines: 'Add at least one line with a quantity above zero, and a required-by date.',
  vendors: 'Invite at least 3 vendors.',
  deadline: 'Enter a closing date and time in the future.',
  quote_fields: 'Fill in every field: prices, freight and days must be numbers of zero or more.',
  no_quotes: 'No quotations to award: bids are still sealed, or none were received.',
  tie: 'Tied on cost and lead time: pick one of the tied vendors and record your perks judgement.',
  not_yours: 'Refused: that purchase order belongs to another vendor.',
  dc_lines: 'Enter the challan number, the delivery date and at least one quantity above zero.',
  grn_lines: 'Enter at least one received quantity above zero; quantities cannot be negative.',
  grn_sum: 'On every line, accepted + rejected must equal received.',
  over_receipt: 'Refused: that would accept more than was ordered on a PO line.',
  dc_po: 'That delivery challan is not for this purchase order.',
  over_dispatch: 'Refused: that is more than is still outstanding on the PO line.',
  file_type: 'Upload the invoice as a PDF or an XLSX (the published template).',
  vendor: 'Pick the vendor this invoice is from.',
  reason: 'An override needs a written reason (at least 10 characters).',
  override_needed: 'A held or blocked invoice can only be approved by an override with a written reason.',
  paid_twice: 'Refused by the database: an invoice with this number is already approved for this vendor. It cannot be paid twice.',
  iban: 'Enter a valid IBAN (e.g. PK36 MEZN 0001 2300 4471 8890) and the bank name.',
  no_request: 'That bank change request is not pending any more.',
  generic: 'Something went wrong. Please try again.',
};
export type ErrorCode = keyof typeof MESSAGES;
export const errorMessage = (code: unknown) =>
  typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? MESSAGES[code as ErrorCode] : undefined;

export function errorCode(e: unknown): ErrorCode {
  switch (errNo(e)) {
    case 50001: return 'closed';
    case 50002: return 'sealed';
    case 50004: return 'not_approved';
    case 50007: return 'over_receipt';
    case 50008: return 'dc_po';
    case 50009: return 'grn_sum';
    case 50011: return 'over_dispatch';
    case 50005: return 'no_request';
    case 50006: return 'reason';
    case 50012: return 'override_needed';
    case 229: return 'role'; // permission denied: the role has no grant for that
    case 50010: return 'role';
    case 33504: return 'not_yours'; // RLS block predicate
    case 2627: case 2601: return 'duplicate';
  }
  if (e instanceof Error && e.name === 'InputError') return e.message as ErrorCode;
  console.error(e);
  return 'generic';
}
export const bad = (code: ErrorCode) => Object.assign(new Error(code), { name: 'InputError' });

// ---------- PR ----------
export type PrInput = {
  requiredBy: string; costCentre?: string; budgetLine?: string; priority?: string; justification?: string;
  lines: { itemCode: string; quantity: number }[];
};

export async function createPr(ctx: DbContext, i: PrInput) {
  if (!i.lines.length || i.lines.some((l) => !(l.quantity > 0))) throw bad('pr_lines');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.requiredBy)) throw bad('pr_lines');
  // ponytail: one PR sequence (seq_pr_hr) shared by all departments; per-department sequences if a 2nd dept raises PRs.
  // ponytail: year is fixed at 2026 like the seeded numbers; sequences don't reset per year anyway.
  const r = await withRole<{ pr_id: number; pr_number: string }>(ctx, `
    SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @n INT = NEXT VALUE FOR app.seq_pr_hr;
    DECLARE @ids TABLE (id INT);
    INSERT app.purchase_requisitions (pr_number, department_id, requested_by, cost_centre, budget_line, priority, justification, required_by)
    OUTPUT inserted.pr_id INTO @ids
    SELECT 'PR-2026-' + d.code + '-' + FORMAT(@n, '000'), d.department_id, ${ME}, @cc, @budget, @priority, @just, @required_by
    FROM app.departments d WHERE d.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT);
    INSERT app.pr_lines (pr_id, item_code, quantity)
    SELECT (SELECT id FROM @ids), item_code, quantity
    FROM OPENJSON(@lines) WITH (item_code NVARCHAR(30) '$.itemCode', quantity DECIMAL(18,2) '$.quantity');
    COMMIT;
    SELECT pr_id, pr_number FROM app.purchase_requisitions WHERE pr_id = (SELECT id FROM @ids);`,
    { cc: i.costCentre || null, budget: i.budgetLine || null, priority: i.priority || 'normal', just: i.justification || null,
      required_by: i.requiredBy, lines: JSON.stringify(i.lines) });
  const row = r.recordset[0];
  return { prId: row.pr_id, prNumber: row.pr_number };
}

export async function decidePr(ctx: DbContext, prId: number, status: 'approved' | 'rejected') {
  await withRole(ctx,
    `UPDATE app.purchase_requisitions SET status = @status, approved_by = ${ME} WHERE pr_id = @pr AND status = 'submitted'`,
    { pr: prId, status });
}

export type PrRow = {
  pr_id: number; pr_number: string; status: string; required_by: Date; created_at: Date;
  requester: string; lines: string; rfq_id: number | null;
};
// RLS decides which PRs come back: a requester gets their department's, procurement gets all.
export async function listPrs(ctx: DbContext) {
  return (await withRole<PrRow>(ctx, `
    SELECT p.pr_id, p.pr_number, p.status, p.required_by, p.created_at, u.display_name AS requester,
      (SELECT STRING_AGG(CONCAT(l.item_code, ' x ', CAST(l.quantity AS FLOAT)), ', ') FROM app.pr_lines l WHERE l.pr_id = p.pr_id) AS lines,
      (SELECT MAX(r.rfq_id) FROM app.rfqs r WHERE r.pr_id = p.pr_id) AS rfq_id
    FROM app.purchase_requisitions p JOIN app.app_users u ON u.user_id = p.requested_by
    ORDER BY p.pr_id DESC`)).recordset;
}

export async function listItems(ctx: DbContext) {
  return (await withRole<{ item_code: string; description: string; uom: string }>(ctx,
    'SELECT item_code, description, uom FROM app.items ORDER BY item_code')).recordset;
}

export async function listVendors(ctx: DbContext) {
  return (await withRole<{ vendor_id: number; name: string }>(ctx,
    "SELECT vendor_id, name FROM app.vendors WHERE status = 'active' ORDER BY name")).recordset;
}

// ---------- RFQ ----------
export async function createRfq(ctx: DbContext, i: { prId: number; vendorIds: number[]; closesAtPkt: string }) {
  const vendorIds = [...new Set(i.vendorIds)];
  if (vendorIds.length < 3) throw bad('vendors');
  let closes: Date;
  try { closes = pktToUtc(i.closesAtPkt); } catch { throw bad('deadline'); }
  if (closes.getTime() <= Date.now()) throw bad('deadline');
  const r = await withRole<{ rfq_id: number; rfq_number: string }>(ctx, `
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM app.purchase_requisitions WHERE pr_id = @pr AND status = 'approved')
      THROW 50004, 'Only an approved requisition can go out to RFQ.', 1;
    BEGIN TRAN;
    DECLARE @n INT = NEXT VALUE FOR app.seq_rfq;
    DECLARE @ids TABLE (id INT);
    INSERT app.rfqs (rfq_number, pr_id, issued_by, closes_at)
    OUTPUT inserted.rfq_id INTO @ids
    VALUES ('RFQ-2026-' + FORMAT(@n, '0000'), @pr, ${ME}, @closes);
    INSERT app.rfq_invites (rfq_id, vendor_id) SELECT (SELECT id FROM @ids), CAST(value AS INT) FROM OPENJSON(@vendors);
    COMMIT;
    SELECT rfq_id, rfq_number FROM app.rfqs WHERE rfq_id = (SELECT id FROM @ids);`,
    { pr: i.prId, closes, vendors: JSON.stringify(vendorIds) });
  const row = r.recordset[0];
  return { rfqId: row.rfq_id, rfqNumber: row.rfq_number };
}

export type RfqRow = {
  rfq_id: number; rfq_number: string; pr_id: number; pr_number: string; closes_at: Date;
  opened_at: Date | null; opened_by_name: string | null; vendors: string;
};
const RFQ_SELECT = `
  SELECT r.rfq_id, r.rfq_number, r.pr_id, p.pr_number, r.closes_at, r.opened_at, ob.display_name AS opened_by_name,
    (SELECT STRING_AGG(v.name, ', ') FROM app.rfq_invites i JOIN app.vendors v ON v.vendor_id = i.vendor_id WHERE i.rfq_id = r.rfq_id) AS vendors
  FROM app.rfqs r JOIN app.purchase_requisitions p ON p.pr_id = r.pr_id LEFT JOIN app.app_users ob ON ob.user_id = r.opened_by`;

export async function listRfqs(ctx: DbContext) {
  return (await withRole<RfqRow>(ctx, `${RFQ_SELECT} ORDER BY r.rfq_id DESC`)).recordset;
}

export async function getRfq(ctx: DbContext, rfqId: number) {
  const rfq = (await withRole<RfqRow>(ctx, `${RFQ_SELECT} WHERE r.rfq_id = @r`, { r: rfqId })).recordset[0];
  const award = (await withRole<{ rationale: string; perks_judgement: string | null; po_id: number; po_number: string }>(ctx, `
    SELECT a.rationale, a.perks_judgement, po.po_id, po.po_number
    FROM app.awards a JOIN app.purchase_orders po ON po.award_id = a.award_id WHERE a.rfq_id = @r`, { r: rfqId })).recordset[0];
  return { rfq, award };
}

// Bid opening: the procedure refuses before closes_at (50002); an early attempt is a security event.
export async function openBids(ctx: DbContext, rfqId: number) {
  try {
    await withRole(ctx, 'EXEC app.usp_open_bids @rfq_id = @r', { r: rfqId });
  } catch (e) {
    if (errNo(e) === 50002) await trackSecurityEvent('bid_open_early_attempt', { rfqId, userId: ctx.userId });
    throw e;
  }
  await trackSecurityEvent('bids_opened', { rfqId, userId: ctx.userId });
}

// ---------- Quotations ----------
export type InviteRow = {
  inviteId: number; rfqId: number; rfqNumber: string; closesAt: Date;
  lines: { itemCode: string; description: string; quantity: number }[];
  submitted: { quotation_ref: string; revision: number; submitted_at: Date } | null;
};

// Vendor inbox: invitations for the signed-in vendor, with the lines to price and its own latest quote (RLS).
export async function vendorInbox(ctx: DbContext): Promise<InviteRow[]> {
  const rows = (await withRole<{
    invite_id: number; rfq_id: number; rfq_number: string; closes_at: Date; item_code: string; description: string;
    quantity: number; quotation_ref: string | null; revision: number | null; submitted_at: Date | null;
  }>(ctx, `
    SELECT i.invite_id, r.rfq_id, r.rfq_number, r.closes_at, l.item_code, it.description, l.quantity,
           q.quotation_ref, q.revision, q.submitted_at
    FROM app.rfq_invites i
    JOIN app.rfqs r ON r.rfq_id = i.rfq_id
    JOIN app.pr_lines l ON l.pr_id = r.pr_id
    JOIN app.items it ON it.item_code = l.item_code
    LEFT JOIN app.v_current_quotations q ON q.invite_id = i.invite_id
    WHERE i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT)
    ORDER BY r.rfq_id DESC, l.item_code`)).recordset;
  const out = new Map<number, InviteRow>();
  for (const x of rows) {
    const inv = out.get(x.invite_id) ?? out.set(x.invite_id, {
      inviteId: x.invite_id, rfqId: x.rfq_id, rfqNumber: x.rfq_number, closesAt: x.closes_at, lines: [],
      submitted: x.quotation_ref ? { quotation_ref: x.quotation_ref, revision: x.revision!, submitted_at: x.submitted_at! } : null,
    }).get(x.invite_id)!;
    inv.lines.push({ itemCode: x.item_code, description: x.description, quantity: x.quantity });
  }
  return [...out.values()];
}

export type QuotationInput = {
  quotationRef: string; freight: number; leadTimeDays: number; fulfilmentDays: number; validUntil: string;
  paymentTerms: string; perks: string; lines: { itemCode: string; quantity: number; unitPrice: number }[];
};

export async function submitQuotation(ctx: DbContext, inviteId: number, q: QuotationInput) {
  const nonNeg = (n: number) => Number.isFinite(n) && n >= 0;
  if (!q.quotationRef.trim() || !q.paymentTerms.trim()) throw bad('quote_fields');
  if (!nonNeg(q.freight) || !Number.isInteger(q.leadTimeDays) || !Number.isInteger(q.fulfilmentDays)
      || q.leadTimeDays < 0 || q.fulfilmentDays < 0 || q.lines.some((l) => !nonNeg(l.unitPrice))) {
    throw bad('quote_fields');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.validUntil)) throw bad('quote_fields');
  // ponytail: no quotation PDF attachment (Blob attachments/) yet; decision pending with Saad. It would upload here.
  await withRole(ctx, `
    EXEC app.usp_submit_quotation @invite_id = @invite, @quotation_ref = @ref, @freight = @freight, @lead = @lead,
      @fulfil = @fulfil, @valid_until = @valid_until, @terms = @terms, @perks = @perks, @lines_json = @lines`,
    { invite: inviteId, ref: q.quotationRef.trim(), freight: q.freight, lead: q.leadTimeDays, fulfil: q.fulfilmentDays,
      valid_until: q.validUntil, terms: q.paymentTerms.trim(), perks: q.perks.trim() || null,
      lines: JSON.stringify(q.lines.map((l) => ({ item_code: l.itemCode, quantity: l.quantity, unit_price: l.unitPrice }))) });
}

// ---------- Ranking, award, PO ----------
type Q = QuoteForRanking & { quotationRef: string; perks: string | null; paymentTerms: string };

// Current quotations for an RFQ. Before bids are opened RLS returns nothing, even to Procurement.
async function currentQuotes(ctx: DbContext, rfqId: number): Promise<Q[]> {
  const rows = (await withRole<{
    quotation_id: number; quotation_ref: string; vendor_name: string; freight_charge: number; lead_time_days: number;
    fulfilment_days: number; perks: string | null; payment_terms: string; item_code: string; quantity: number; unit_price: number;
  }>(ctx, `
    SELECT q.quotation_id, q.quotation_ref, v.name AS vendor_name, q.freight_charge, q.lead_time_days, q.fulfilment_days,
           q.perks, q.payment_terms, l.item_code, l.quantity, l.unit_price
    FROM app.v_current_quotations q
    JOIN app.rfq_invites i ON i.invite_id = q.invite_id
    JOIN app.vendors v ON v.vendor_id = i.vendor_id
    JOIN app.quotation_lines l ON l.quotation_id = q.quotation_id
    WHERE i.rfq_id = @r`, { r: rfqId })).recordset;
  const m = new Map<number, Q>();
  for (const x of rows) {
    const q = m.get(x.quotation_id) ?? m.set(x.quotation_id, {
      quotationId: x.quotation_id, quotationRef: x.quotation_ref, vendorName: x.vendor_name, freightCharge: x.freight_charge,
      leadTimeDays: x.lead_time_days, fulfilmentDays: x.fulfilment_days, perks: x.perks, paymentTerms: x.payment_terms,
      perksScore: null, lines: [],
    }).get(x.quotation_id)!;
    q.lines.push({ itemCode: x.item_code, quantity: x.quantity, unitPrice: x.unit_price });
  }
  return [...m.values()];
}

export async function rankRfq(ctx: DbContext, rfqId: number) {
  return rankQuotations(await currentQuotes(ctx, rfqId));
}

// Award + PO + PO lines in one transaction. If cost and lead time tie, Procurement picks among the tied
// quotes (quotationId) and must write its perks judgement; otherwise the ranking's winner is used.
export async function awardRfq(ctx: DbContext, rfqId: number, o: { perksJudgement?: string; quotationId?: number }) {
  const r = await rankRfq(ctx, rfqId);
  if (!r.ranked.length) throw bad('no_quotes');
  const judgement = o.perksJudgement?.trim() || null;
  let winner = r.winner;
  let rationale = r.rationale;
  if (!winner) {
    const [a] = r.ranked;
    winner = r.ranked.find((q) => q.quotationId === o.quotationId && q.landedCost === a.landedCost && q.leadTimeDays === a.leadTimeDays) ?? null;
    if (!winner || !judgement) throw bad('tie');
    rationale += ` Awarded to ${winner.vendorName} on Procurement's perks judgement.`;
  }
  const res = await withRole<{ po_id: number; po_number: string }>(ctx, `
    SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @a TABLE (id INT); DECLARE @p TABLE (id INT);
    INSERT app.awards (rfq_id, quotation_id, landed_cost, rationale, perks_judgement, awarded_by)
    OUTPUT inserted.award_id INTO @a
    VALUES (@rfq, @q, @landed, @rationale, @judgement, ${ME});
    DECLARE @n INT = NEXT VALUE FOR app.seq_po;
    INSERT app.purchase_orders (po_number, award_id, vendor_id, delivery_deadline, payment_terms)
    OUTPUT inserted.po_id INTO @p
    SELECT 'PO-2026-' + FORMAT(@n, '0000'), (SELECT id FROM @a), i.vendor_id, pr.required_by, q.payment_terms
    FROM app.quotations q
    JOIN app.rfq_invites i ON i.invite_id = q.invite_id
    JOIN app.rfqs r ON r.rfq_id = i.rfq_id
    JOIN app.purchase_requisitions pr ON pr.pr_id = r.pr_id
    WHERE q.quotation_id = @q AND r.rfq_id = @rfq;
    -- RLS hides quotations until bids are opened, so a sealed RFQ also lands here
    IF @@ROWCOUNT <> 1 THROW 50002, 'Bids are not open, or that quotation is not part of this RFQ.', 1;
    INSERT app.po_lines (po_id, item_code, quantity, unit_price)
    SELECT (SELECT id FROM @p), item_code, quantity, unit_price FROM app.quotation_lines WHERE quotation_id = @q;
    COMMIT;
    SELECT po_id, po_number FROM app.purchase_orders WHERE po_id = (SELECT id FROM @p);`,
    { rfq: rfqId, q: winner.quotationId, landed: winner.landedCost, rationale, judgement });
  const row = res.recordset[0];
  return { poId: row.po_id, poNumber: row.po_number };
}

export async function getPo(ctx: DbContext, poId: number) {
  const head = (await withRole<{ po_number: string; vendor_name: string; delivery_deadline: Date; payment_terms: string; status: string }>(ctx, `
    SELECT po.po_number, v.name AS vendor_name, po.delivery_deadline, po.payment_terms, po.status
    FROM app.purchase_orders po JOIN app.vendors v ON v.vendor_id = po.vendor_id WHERE po.po_id = @p`, { p: poId })).recordset[0];
  if (!head) return null;
  const lines = (await withRole<{ item_code: string; description: string; quantity: number; unit_price: number }>(ctx, `
    SELECT l.item_code, it.description, l.quantity, l.unit_price
    FROM app.po_lines l JOIN app.items it ON it.item_code = l.item_code WHERE l.po_id = @p ORDER BY l.item_code`, { p: poId })).recordset;
  const mapped = lines.map((l) => ({ itemCode: l.item_code, description: l.description, quantity: l.quantity, unitPrice: l.unit_price }));
  return {
    poNumber: head.po_number, vendorName: head.vendor_name, deliveryDeadline: head.delivery_deadline,
    paymentTerms: head.payment_terms, status: head.status, lines: mapped,
    total: Math.round(mapped.reduce((s, l) => s + l.quantity * l.unitPrice, 0) * 100) / 100,
  };
}
