// Fulfilment: PO -> delivery challan (vendor) -> goods received note (warehouse).
// Every call runs as the signed-in role (withRole); who-did-it columns come from SESSION_CONTEXT, not the caller.
import { withRole, type DbContext } from '@/lib/db';
import { bad } from '@/lib/repo/sourcing';

const ME = "CAST(SESSION_CONTEXT(N'user_id') AS INT)";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const qty = (n: number) => Number.isFinite(n) && n >= 0;

export type OpenPo = {
  poId: number; poNumber: string; vendorName: string; status: string;
  lines: { poLineId: number; itemCode: string; ordered: number; delivered: number; received: number; accepted: number; open: number }[];
  dcs: { dcId: number; dcNumber: string; deliveredOn: Date }[];
};

// POs still waiting for goods, with per-line totals so far. RLS gives a vendor only its own POs and DCs.
export async function openPos(ctx: DbContext): Promise<OpenPo[]> {
  const lines = (await withRole<{
    po_id: number; po_number: string; vendor_name: string; status: string; po_line_id: number; item_code: string;
    ordered: number; delivered: number; received: number; accepted: number;
  }>(ctx, `
    SELECT po.po_id, po.po_number, v.name AS vendor_name, po.status, pl.po_line_id, pl.item_code, pl.quantity AS ordered,
           ISNULL(d.delivered, 0) AS delivered, ISNULL(g.received, 0) AS received, ISNULL(g.accepted, 0) AS accepted
    FROM app.purchase_orders po
    JOIN app.vendors v ON v.vendor_id = po.vendor_id
    JOIN app.po_lines pl ON pl.po_id = po.po_id
    OUTER APPLY (SELECT SUM(qty_delivered) AS delivered FROM app.dc_lines WHERE po_line_id = pl.po_line_id) d
    OUTER APPLY (SELECT SUM(qty_received) AS received, SUM(qty_accepted) AS accepted FROM app.grn_lines WHERE po_line_id = pl.po_line_id) g
    WHERE po.status IN ('open', 'partially_received')
    ORDER BY po.po_id DESC, pl.item_code`)).recordset;
  const dcs = (await withRole<{ dc_id: number; dc_number: string; po_id: number; delivered_on: Date }>(ctx, `
    SELECT dc.dc_id, dc.dc_number, dc.po_id, dc.delivered_on
    FROM app.delivery_challans dc JOIN app.purchase_orders po ON po.po_id = dc.po_id
    WHERE po.status IN ('open', 'partially_received') ORDER BY dc.dc_id`)).recordset;
  const out = new Map<number, OpenPo>();
  for (const x of lines) {
    const po = out.get(x.po_id) ?? out.set(x.po_id, {
      poId: x.po_id, poNumber: x.po_number, vendorName: x.vendor_name, status: x.status, lines: [], dcs: [],
    }).get(x.po_id)!;
    po.lines.push({
      poLineId: x.po_line_id, itemCode: x.item_code, ordered: x.ordered, delivered: x.delivered,
      received: x.received, accepted: x.accepted, open: x.ordered - x.accepted,
    });
  }
  for (const d of dcs) out.get(d.po_id)?.dcs.push({ dcId: d.dc_id, dcNumber: d.dc_number, deliveredOn: d.delivered_on });
  return [...out.values()];
}

// Vendor files its delivery challan. The RLS BLOCK predicate refuses a DC on another vendor's PO (33504).
export async function recordDispatch(ctx: DbContext, poId: number,
  i: { dcNumber: string; deliveredOn: string; lines: { poLineId: number; qty: number }[] }) {
  const lines = i.lines.filter((l) => l.qty !== 0);
  if (!i.dcNumber.trim() || !DATE.test(i.deliveredOn) || !lines.length || lines.some((l) => !qty(l.qty))) throw bad('dc_lines');
  // ponytail: no scanned challan upload; attachment_uri stays NULL (invoice upload in Task 16 shows the Blob pattern).
  const r = await withRole<{ dc_id: number }>(ctx, `
    SET XACT_ABORT ON;
    BEGIN TRAN;
    -- a DC line may not exceed what is still outstanding (ordered - accepted so far); replacements for rejects still fit
    IF EXISTS (SELECT 1 FROM OPENJSON(@lines) WITH (po_line_id INT '$.poLineId', qty DECIMAL(18,2) '$.qty') x
               JOIN app.po_lines pl ON pl.po_line_id = x.po_line_id AND pl.po_id = @po
               WHERE x.qty > pl.quantity - ISNULL((SELECT SUM(g.qty_accepted) FROM app.grn_lines g WHERE g.po_line_id = pl.po_line_id), 0))
      THROW 50011, 'Dispatched quantity exceeds the outstanding PO quantity.', 1;
    DECLARE @ids TABLE (id INT);
    INSERT app.delivery_challans (dc_number, po_id, delivered_on) OUTPUT inserted.dc_id INTO @ids VALUES (@dc, @po, @on);
    INSERT app.dc_lines (dc_id, po_line_id, qty_delivered)
    SELECT (SELECT id FROM @ids), pl.po_line_id, x.qty
    FROM OPENJSON(@lines) WITH (po_line_id INT '$.poLineId', qty DECIMAL(18,2) '$.qty') x
    JOIN app.po_lines pl ON pl.po_line_id = x.po_line_id AND pl.po_id = @po;  -- only this PO's lines
    COMMIT;
    SELECT id AS dc_id FROM @ids;`,
    { dc: i.dcNumber.trim(), po: poId, on: i.deliveredOn, lines: JSON.stringify(lines) });
  return r.recordset[0].dc_id;
}

// Warehouse records a GRN against the PO (optionally against one of its DCs), then moves the PO status.
export async function recordGrn(ctx: DbContext, poId: number,
  i: { dcId: number | null; lines: { poLineId: number; received: number; accepted: number; rejected: number }[] }) {
  const lines = i.lines.filter((l) => l.received || l.accepted || l.rejected);
  if (!lines.length || lines.some((l) => !qty(l.received) || !qty(l.accepted) || !qty(l.rejected))) throw bad('grn_lines');
  const r = await withRole<{ grn_id: number; grn_number: string }>(ctx, `
    SET XACT_ABORT ON;
    BEGIN TRAN;
    -- lock the PO row: two receipts at once can't both pass the cumulative check
    DECLARE @lock INT; SELECT @lock = po_id FROM app.purchase_orders WITH (UPDLOCK) WHERE po_id = @po;
    IF @dc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.delivery_challans WHERE dc_id = @dc AND po_id = @po)
      THROW 50008, 'That delivery challan is not for this purchase order.', 1;
    DECLARE @l TABLE (po_line_id INT, received DECIMAL(18,2), accepted DECIMAL(18,2), rejected DECIMAL(18,2));
    INSERT @l
    SELECT x.po_line_id, x.received, x.accepted, x.rejected
    FROM OPENJSON(@lines) WITH (po_line_id INT '$.poLineId', received DECIMAL(18,2) '$.received',
                                accepted DECIMAL(18,2) '$.accepted', rejected DECIMAL(18,2) '$.rejected') x
    JOIN app.po_lines pl ON pl.po_line_id = x.po_line_id AND pl.po_id = @po;  -- only this PO's lines
    -- checked here before NEXT VALUE, not left to ck_grn_lines_sum: a failed insert would burn a GRN number
    IF EXISTS (SELECT 1 FROM @l WHERE accepted + rejected <> received)
      THROW 50009, 'Accepted + rejected must equal received on every line.', 1;
    IF EXISTS (SELECT 1 FROM @l x JOIN app.po_lines pl ON pl.po_line_id = x.po_line_id
               -- cap ACCEPTED, not received: replacements for rejected units must still be receivable
               WHERE x.accepted + ISNULL((SELECT SUM(g.qty_accepted) FROM app.grn_lines g WHERE g.po_line_id = x.po_line_id), 0) > pl.quantity)
      THROW 50007, 'Cumulative accepted quantity would exceed the ordered quantity.', 1;
    DECLARE @n INT = NEXT VALUE FOR app.seq_grn;
    DECLARE @ids TABLE (id INT);
    INSERT app.grns (grn_number, po_id, dc_id, received_by, received_on)
    OUTPUT inserted.grn_id INTO @ids
    VALUES ('GRN-2026-' + FORMAT(@n, '0000'), @po, @dc, ${ME},
            CAST(SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Pakistan Standard Time' AS DATE));
    INSERT app.grn_lines (grn_id, po_line_id, qty_received, qty_accepted, qty_rejected)
    SELECT (SELECT id FROM @ids), po_line_id, received, accepted, rejected FROM @l;
    -- status from cumulative ACCEPTED, not received: rejected units still have to be replaced, so they keep the PO open
    -- (spec demo: 12 accepted of 16 -> open balance 4, matching what the invoice match pays against)
    UPDATE app.purchase_orders
    SET status = CASE WHEN EXISTS (
      SELECT 1 FROM app.po_lines pl WHERE pl.po_id = @po
        AND pl.quantity > ISNULL((SELECT SUM(g.qty_accepted) FROM app.grn_lines g WHERE g.po_line_id = pl.po_line_id), 0)
    ) THEN 'partially_received' ELSE 'received' END
    WHERE po_id = @po;
    COMMIT;
    SELECT grn_id, grn_number FROM app.grns WHERE grn_id = (SELECT id FROM @ids);`,
    { po: poId, dc: i.dcId, lines: JSON.stringify(lines) });
  const row = r.recordset[0];
  return { grnId: row.grn_id, grnNumber: row.grn_number };
}

// ---------- Documents (PO / DC / GRN rendered from rows, components/docs.tsx) ----------
export type DocKind = 'po' | 'grn' | 'dc';
export type PoDoc = {
  poNumber: string; poDate: Date | null; vendorName: string; vendorEmail: string; rfqNumber: string | null; quotationRef: string | null;
  prNumber: string | null; deliveryDeadline: Date; paymentTerms: string; freight: number; rationale: string | null; preparedBy: string | null;
  lines: { itemCode: string; description: string; uom: string; quantity: number; unitPrice: number }[];
};
export type GrnDoc = {
  grnNumber: string; receivedOn: Date; poNumber: string; dcNumber: string | null; vendorName: string; receivedBy: string;
  poQty: number; cumulativeReceived: number;
  lines: { itemCode: string; description: string; uom: string; ordered: number; received: number; accepted: number; rejected: number; short: number }[];
};
export type DcDoc = {
  dcNumber: string; deliveredOn: Date; poNumber: string; vendorName: string; vendorEmail: string; vendorTax: string;
  lines: { itemCode: string; description: string; uom: string; ordered: number; delivered: number; balance: number }[];
};
export type PoDocs = { po: PoDoc; grns: GrnDoc[]; dcs: DcDoc[] };

// A PO with all its GRNs and DCs, found by PO id or by any one document's number. RLS decides visibility: every
// lookup and every query goes through purchase_orders / grns / delivery_challans, so a vendor gets only its own
// (null = not visible). PR and quotation refs come back NULL for roles RLS hides them from (warehouse, vendor).
// ponytail: DC numbers are the vendor's own and not unique; a number shared across vendors shows the newest DC.
export async function getDocuments(ctx: DbContext, key: { poId: number } | { kind: DocKind; number: string }): Promise<PoDocs | null> {
  const r = await withRole(ctx, `
    DECLARE @p INT = COALESCE(@po_id,
      (SELECT po_id FROM app.purchase_orders WHERE @kind = 'po' AND po_number = @number),
      (SELECT po_id FROM app.grns WHERE @kind = 'grn' AND grn_number = @number),
      (SELECT TOP 1 po_id FROM app.delivery_challans WHERE @kind = 'dc' AND dc_number = @number ORDER BY dc_id DESC));
    SELECT po.po_number, po.delivery_deadline, po.payment_terms, v.name AS vendor_name, v.email AS vendor_email, v.ntn, v.strn,
           a.awarded_at, a.rationale, u.display_name AS prepared_by, r.rfq_number, pr.pr_number, q.quotation_ref, q.freight_charge
    FROM app.purchase_orders po JOIN app.vendors v ON v.vendor_id = po.vendor_id
    LEFT JOIN app.awards a ON a.award_id = po.award_id
    LEFT JOIN app.app_users u ON u.user_id = a.awarded_by
    LEFT JOIN app.rfqs r ON r.rfq_id = a.rfq_id
    LEFT JOIN app.purchase_requisitions pr ON pr.pr_id = r.pr_id
    LEFT JOIN app.quotations q ON q.quotation_id = a.quotation_id
    WHERE po.po_id = @p;
    SELECT pl.po_line_id, pl.item_code, it.description, it.uom, pl.quantity, pl.unit_price
    FROM app.po_lines pl JOIN app.purchase_orders po ON po.po_id = pl.po_id JOIN app.items it ON it.item_code = pl.item_code
    WHERE pl.po_id = @p ORDER BY pl.po_line_id;
    SELECT g.grn_id, g.grn_number, g.received_on, dc.dc_number, u.display_name AS received_by, gl.po_line_id, gl.qty_received, gl.qty_accepted, gl.qty_rejected
    FROM app.grns g JOIN app.grn_lines gl ON gl.grn_id = g.grn_id JOIN app.app_users u ON u.user_id = g.received_by
    LEFT JOIN app.delivery_challans dc ON dc.dc_id = g.dc_id
    WHERE g.po_id = @p ORDER BY g.grn_id, gl.po_line_id;
    SELECT dc.dc_id, dc.dc_number, dc.delivered_on, dl.po_line_id, dl.qty_delivered
    FROM app.delivery_challans dc JOIN app.dc_lines dl ON dl.dc_id = dc.dc_id
    WHERE dc.po_id = @p ORDER BY dc.dc_id, dl.po_line_id;`,
  'poId' in key ? { po_id: key.poId, kind: null, number: null } : { po_id: null, kind: key.kind, number: key.number });
  const [[h], poLines, grnRows, dcRows] = r.recordsets as unknown as [
    { po_number: string; delivery_deadline: Date; payment_terms: string; vendor_name: string; vendor_email: string; ntn: string; strn: string | null;
      awarded_at: Date | null; rationale: string | null; prepared_by: string | null; rfq_number: string | null; pr_number: string | null;
      quotation_ref: string | null; freight_charge: number | null }[],
    { po_line_id: number; item_code: string; description: string; uom: string; quantity: number; unit_price: number }[],
    { grn_id: number; grn_number: string; received_on: Date; dc_number: string | null; received_by: string; po_line_id: number;
      qty_received: number; qty_accepted: number; qty_rejected: number }[],
    { dc_id: number; dc_number: string; delivered_on: Date; po_line_id: number; qty_delivered: number }[],
  ];
  if (!h) return null;
  const pl = new Map(poLines.map((l) => [l.po_line_id, l]));
  const item = (id: number) => ({ itemCode: pl.get(id)!.item_code, description: pl.get(id)!.description, uom: pl.get(id)!.uom, ordered: pl.get(id)!.quantity });
  const groups = <T, K>(rows: T[], k: (r: T) => K) => [...rows.reduce((m, x) => m.set(k(x), [...(m.get(k(x)) ?? []), x]), new Map<K, T[]>()).values()];
  // running totals per PO line, in document order: "short" / "balance" as of each document, like the paper ones
  const received = new Map<number, number>(), delivered = new Map<number, number>();
  const add = (m: Map<number, number>, id: number, n: number) => m.set(id, (m.get(id) ?? 0) + n).get(id)!;
  const poQty = poLines.reduce((t, l) => t + l.quantity, 0);
  return {
    po: {
      poNumber: h.po_number, poDate: h.awarded_at, vendorName: h.vendor_name, vendorEmail: h.vendor_email, rfqNumber: h.rfq_number,
      quotationRef: h.quotation_ref, prNumber: h.pr_number, deliveryDeadline: h.delivery_deadline, paymentTerms: h.payment_terms,
      freight: h.freight_charge ?? 0, rationale: h.rationale, preparedBy: h.prepared_by,
      lines: poLines.map((l) => ({ itemCode: l.item_code, description: l.description, uom: l.uom, quantity: l.quantity, unitPrice: l.unit_price })),
    },
    grns: groups(grnRows, (g) => g.grn_id).map((g) => ({
      grnNumber: g[0].grn_number, receivedOn: g[0].received_on, poNumber: h.po_number, dcNumber: g[0].dc_number, vendorName: h.vendor_name,
      receivedBy: g[0].received_by, poQty,
      lines: g.map((l) => ({ ...item(l.po_line_id), received: l.qty_received, accepted: l.qty_accepted, rejected: l.qty_rejected,
        short: item(l.po_line_id).ordered - add(received, l.po_line_id, l.qty_received) })),
      cumulativeReceived: [...received.values()].reduce((t, n) => t + n, 0),
    })),
    dcs: groups(dcRows, (d) => d.dc_id).map((d) => ({
      dcNumber: d[0].dc_number, deliveredOn: d[0].delivered_on, poNumber: h.po_number, vendorName: h.vendor_name, vendorEmail: h.vendor_email,
      vendorTax: `NTN ${h.ntn}${h.strn ? ` | STRN ${h.strn}` : ''}`, // masked for every role but Finance (030_masking)
      lines: d.map((l) => ({ ...item(l.po_line_id), delivered: l.qty_delivered, balance: item(l.po_line_id).ordered - add(delivered, l.po_line_id, l.qty_delivered) })),
    })),
  };
}
