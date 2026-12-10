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
