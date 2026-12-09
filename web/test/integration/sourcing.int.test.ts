import { describe, it, expect, beforeAll } from 'vitest';
import type { DbContext } from '@/lib/db';
import {
  createPr, decidePr, createRfq, vendorInbox, submitQuotation, openBids, rankRfq, awardRfq, getPo,
} from '@/lib/repo/sourcing';
import { devExec } from './dev';
import mugs from '../../../scenarios/data/01_mugs.json';
import ref from '../../../scenarios/data/00_reference.json';

const errNo = (e: unknown) => (e as { number?: number; originalError?: { info?: { number?: number } } })?.number
  ?? (e as { originalError?: { info?: { number?: number } } })?.originalError?.info?.number;

// The seeded demo users (db/seed/100_reference.sql), by display name and by vendor key (kpp, zenith, ...).
const ctxs = {} as Record<string, DbContext>;

// PKT wall time one hour from now, as a datetime-local input would send it.
const pktInOneHour = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 16);

describe.skipIf(!process.env.INTEGRATION)('sourcing flow, mugs scenario (integration)', { timeout: 120_000 }, () => {
  const vendorUser: Record<string, string> = {};

  beforeAll(async () => {
    const users = (await devExec(`
      SELECT u.user_id, u.display_name, u.role, u.department_id, u.vendor_id, v.name AS vendor_name
      FROM app.app_users u LEFT JOIN app.vendors v ON v.vendor_id = u.vendor_id`)).recordset;
    for (const u of users) {
      ctxs[u.display_name] = { role: u.role, userId: u.user_id, departmentId: u.department_id, vendorId: u.vendor_id };
    }
    for (const [key, { name }] of Object.entries(ref.vendors)) {
      vendorUser[key] = users.find((u) => u.vendor_name === name)!.display_name;
    }
  }, 60_000);

  it('PR -> RFQ -> 4 sealed quotes -> open -> award -> PO', async () => {
    const sara = ctxs['Sara Ahmed'];
    const bilal = ctxs['Bilal Yousuf'];

    // Exact numbers (PR-2026-HR-089, PO-2026-0155) only hold on a fresh db-rebuild: every run consumes the
    // sequences, so assert the format here.
    const pr = await createPr(sara, {
      requiredBy: '2026-07-23', costCentre: mugs.pr.cost_centre, budgetLine: mugs.pr.budget,
      priority: 'normal', justification: mugs.pr.justification,
      lines: mugs.pr.lines.map((l) => ({ itemCode: l.item, quantity: l.qty })),
    });
    expect(pr.prNumber).toMatch(/^PR-2026-HR-\d{3}$/);

    await decidePr(bilal, pr.prId, 'approved');

    const vendorIds: number[] = [];
    for (const key of mugs.rfq.invited) vendorIds.push(ctxs[vendorUser[key]].vendorId!);
    const rfq = await createRfq(bilal, { prId: pr.prId, vendorIds, closesAtPkt: pktInOneHour() });
    expect(rfq.rfqNumber).toMatch(/^RFQ-2026-\d{4}$/);

    for (const q of mugs.quotes) {
      const v = ctxs[vendorUser[q.vendor]];
      const invite = (await vendorInbox(v)).find((i) => i.rfqId === rfq.rfqId)!;
      expect(invite.lines).toEqual([{ itemCode: 'NB-MUG-350W', description: expect.any(String), quantity: 16 }]);
      await submitQuotation(v, invite.inviteId, {
        quotationRef: q.number, freight: q.freight, leadTimeDays: q.lead, fulfilmentDays: q.fulfil,
        validUntil: q.valid_iso, paymentTerms: '30 days from invoice date', perks: q.perks,
        lines: [{ itemCode: 'NB-MUG-350W', quantity: 16, unitPrice: q.price }],
      });
    }

    let early: unknown;
    await openBids(bilal, rfq.rfqId).catch((e) => (early = e));
    expect(errNo(early)).toBe(50002);

    await devExec('UPDATE app.rfqs SET closes_at = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE rfq_id = @r', { r: rfq.rfqId });
    await openBids(bilal, rfq.rfqId);

    const ranking = await rankRfq(bilal, rfq.rfqId);
    expect(ranking.ranked).toHaveLength(4);
    expect(ranking.winner?.vendorName).toBe('Karachi Print & Promo');
    expect(ranking.rationale).toContain('lead time');

    const { poId, poNumber } = await awardRfq(bilal, rfq.rfqId, {});
    expect(poNumber).toMatch(/^PO-2026-\d{4}$/);

    const po = (await getPo(bilal, poId))!;
    expect(po.vendorName).toBe('Karachi Print & Promo');
    expect(po.lines).toEqual([expect.objectContaining({ itemCode: 'NB-MUG-350W', quantity: 16, unitPrice: 450 })]);
    expect(po.total).toBe(7200);
    expect(po.total.toFixed(2)).toBe('7200.00');

    // one award per RFQ: a second award attempt is refused by the database
    let again: unknown;
    await awardRfq(bilal, rfq.rfqId, {}).catch((e) => (again = e));
    expect(errNo(again)).toBe(2627);
  });
});
