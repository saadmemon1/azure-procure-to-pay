import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { DbContext } from '@/lib/db';
import { errorCode } from '@/lib/repo/sourcing';
import { getDocuments, openPos, recordDispatch, recordGrn } from '@/lib/repo/fulfilment';
import { devExec } from './dev';

const sfx = randomUUID().slice(0, 8).toUpperCase();
const ctxs = {} as Record<string, DbContext>;
const f = {} as { poId: number; lineId: number; dcId: number };

async function code(p: Promise<unknown>) {
  try { await p; } catch (e) { return errorCode(e); }
  throw new Error('expected the call to fail, but it succeeded');
}
const line = (received: number, accepted: number, rejected: number) =>
  [{ poLineId: f.lineId, received, accepted, rejected }];
const po = async (c: DbContext) => (await openPos(c)).find((p) => p.poId === f.poId);
const status = async () =>
  (await devExec('SELECT status FROM app.purchase_orders WHERE po_id = @p', { p: f.poId })).recordset[0].status;

describe.skipIf(!process.env.INTEGRATION)('fulfilment: DC + GRN (integration)', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    for (const u of (await devExec('SELECT user_id, display_name, role, department_id, vendor_id FROM app.app_users')).recordset) {
      ctxs[u.display_name] = { role: u.role, userId: u.user_id, departmentId: u.department_id, vendorId: u.vendor_id };
    }
    // A PO for 16 mugs to Karachi Print & Promo (Imran Qureshi), inserted directly: sourcing has its own test.
    const r = await devExec(`
      INSERT app.purchase_orders (po_number, vendor_id, delivery_deadline, payment_terms) VALUES (@n, @v, '2026-07-23', 'Net 30');
      DECLARE @po INT = SCOPE_IDENTITY();
      INSERT app.po_lines (po_id, item_code, quantity, unit_price) VALUES (@po, 'NB-MUG-350W', 16, 450);
      SELECT @po AS po_id, SCOPE_IDENTITY() AS line_id;`,
    { n: `PO-T-${sfx}`, v: ctxs['Imran Qureshi'].vendorId });
    f.poId = r.recordset[0].po_id;
    f.lineId = Number(r.recordset[0].line_id);
  });

  it('vendor records a DC for 12 of 16; another vendor is refused', async () => {
    expect(await code(recordDispatch(ctxs['Imran Qureshi'], f.poId, {
      dcNumber: `DC-O-${sfx}`, deliveredOn: '2026-07-20', lines: [{ poLineId: f.lineId, qty: 17 }],
    }))).toBe('over_dispatch');
    f.dcId = await recordDispatch(ctxs['Imran Qureshi'], f.poId, {
      dcNumber: `DC-${sfx}`, deliveredOn: '2026-07-20', lines: [{ poLineId: f.lineId, qty: 12 }],
    });
    expect((await po(ctxs['Imran Qureshi']))!.lines[0]).toMatchObject({ ordered: 16, delivered: 12 });
    expect(await code(recordDispatch(ctxs['Nadia Iqbal'], f.poId, {
      dcNumber: `DC-X-${sfx}`, deliveredOn: '2026-07-20', lines: [{ poLineId: f.lineId, qty: 12 }],
    }))).toBe('not_yours');
  });

  it('accepted + rejected must equal received', async () => {
    expect(await code(recordGrn(ctxs['Tariq Mahmood'], f.poId, { dcId: f.dcId, lines: line(12, 10, 1) }))).toBe('grn_sum');
  });

  it('GRN for 12 of 16: partially received, open balance 4', async () => {
    const g = await recordGrn(ctxs['Tariq Mahmood'], f.poId, { dcId: f.dcId, lines: line(12, 12, 0) });
    // exactly GRN-2026-0219 only on a fresh db-rebuild: every run draws from seq_grn
    expect(g.grnNumber).toMatch(/^GRN-2026-\d{4}$/);
    expect(await status()).toBe('partially_received');
    expect((await po(ctxs['Tariq Mahmood']))!.lines[0]).toMatchObject({ ordered: 16, received: 12, accepted: 12, open: 4 });
  });

  it('receiving more than ordered is refused', async () => {
    expect(await code(recordGrn(ctxs['Tariq Mahmood'], f.poId, { dcId: null, lines: line(5, 5, 0) }))).toBe('over_receipt');
  });

  it('second GRN for the remaining 4: PO received', async () => {
    await recordGrn(ctxs['Tariq Mahmood'], f.poId, { dcId: null, lines: line(4, 4, 0) });
    expect(await status()).toBe('received');
  });

  it('documents: one PO with its DC and both GRNs, running balances; another vendor sees nothing (RLS)', async () => {
    const d = (await getDocuments(ctxs['Imran Qureshi'], { kind: 'dc', number: `DC-${sfx}` }))!;
    expect(d.po).toMatchObject({ poNumber: `PO-T-${sfx}`, poDate: null, rfqNumber: null, freight: 0 });
    expect(d.dcs.map((x) => [x.dcNumber, x.lines[0].delivered, x.lines[0].balance])).toEqual([[`DC-${sfx}`, 12, 4]]);
    expect(d.grns.map((g) => [g.dcNumber, g.lines[0].accepted, g.lines[0].short, g.cumulativeReceived])).toEqual([[`DC-${sfx}`, 12, 4, 12], [null, 4, 0, 16]]);
    const g = (await getDocuments(ctxs['Tariq Mahmood'], { kind: 'grn', number: d.grns[1].grnNumber }))!;
    expect(g.po.poNumber).toBe(`PO-T-${sfx}`);
    expect(await getDocuments(ctxs['Nadia Iqbal'], { kind: 'po', number: `PO-T-${sfx}` })).toBeNull();
    expect(await getDocuments(ctxs['Nadia Iqbal'], { poId: f.poId })).toBeNull();
  });
});
