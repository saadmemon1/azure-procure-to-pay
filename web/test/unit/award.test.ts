import { describe, it, expect } from 'vitest';
import { rankQuotations, type QuoteForRanking } from '@/lib/award';

const q = (id: number, price: number, freight: number, lead: number, perks: number | null = null): QuoteForRanking => ({
  quotationId: id, vendorName: 'ABCD'[id - 1], lines: [{ itemCode: 'NB-MUG-350W', quantity: 16, unitPrice: price }],
  freightCharge: freight, leadTimeDays: lead, fulfilmentDays: 3, perksScore: perks,
});
const ref = () => [q(4, 510, 0, 4), q(3, 480, 0, 3), q(2, 420, 480, 7), q(1, 450, 0, 5)];

describe('rankQuotations', () => {
  it('landed costs are 7200, 7200, 7680, 8160', () => {
    expect(rankQuotations(ref()).ranked.map((r) => r.landedCost)).toEqual([7200, 7200, 7680, 8160]);
  });
  it('A wins on lead time over B', () => {
    const r = rankQuotations(ref());
    expect(r.winner?.vendorName).toBe('A');
    expect(r.ranked.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(r.rationale).toContain('tied at total landed cost PKR 7,200.00');
    expect(r.rationale).toContain('shorter lead time (5 vs 7 days)');
  });
  it('full tie on cost and lead time without perks → winner null, needsPerksJudgement true', () => {
    const r = rankQuotations([q(1, 450, 0, 5), q(2, 450, 0, 5)]);
    expect(r.winner).toBeNull();
    expect(r.needsPerksJudgement).toBe(true);
  });
  it('perks break a full tie', () => {
    const r = rankQuotations([q(1, 450, 0, 5, 2), q(2, 450, 0, 5, 4)]);
    expect(r.winner?.vendorName).toBe('B');
    expect(r.needsPerksJudgement).toBe(false);
    expect(r.rationale).toContain('perks');
  });
  it('money compared to 2 decimals', () => {
    const r = rankQuotations([q(1, 450.00025, 0, 5), q(2, 450, 0, 7)]);
    expect(r.winner?.vendorName).toBe('A');
    expect(r.rationale).toContain('shorter lead time (5 vs 7 days)');
  });
});
