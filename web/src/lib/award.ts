export type QuoteForRanking = { quotationId: number; vendorName: string; lines: { itemCode: string; quantity: number; unitPrice: number }[]; freightCharge: number; leadTimeDays: number; fulfilmentDays: number; perksScore: number | null };
export type RankedQuote = QuoteForRanking & { landedCost: number; rank: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
const pkr = (n: number) => 'PKR ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function rankQuotations<T extends QuoteForRanking>(quotes: T[]) {
  const ranked: (T & { landedCost: number; rank: number })[] = quotes
    .map((q) => ({ ...q, landedCost: r2(q.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) + q.freightCharge), rank: 0 }))
    .sort((a, b) => a.landedCost - b.landedCost || a.leadTimeDays - b.leadTimeDays || (b.perksScore ?? -1) - (a.perksScore ?? -1))
    .map((q, i) => ({ ...q, rank: i + 1 }));
  const [a, b] = ranked;
  if (!a) return { ranked, winner: null, needsPerksJudgement: false, rationale: 'No quotations to rank.' };
  const costTie = !!b && a.landedCost === b.landedCost;
  const leadTie = costTie && a.leadTimeDays === b.leadTimeDays;
  const perksTie = leadTie && (a.perksScore ?? -1) === (b.perksScore ?? -1);
  // ponytail: only the top two are compared; a 3-way tie is reported as a tie of the top pair
  const head = costTie ? `${a.vendorName} and ${b.vendorName} tied at total landed cost ${pkr(a.landedCost)}` : `${a.vendorName} has the lowest total landed cost, ${pkr(a.landedCost)}`;
  const tail = perksTie ? `; also tied on lead time (${a.leadTimeDays} days), Procurement to judge perks`
    : leadTie ? `; ${a.vendorName} wins on perks`
    : costTie ? `; ${a.vendorName} wins on shorter lead time (${a.leadTimeDays} vs ${b.leadTimeDays} days)` : '';
  return { ranked, winner: perksTie ? null : a, needsPerksJudgement: perksTie, rationale: head + tail + '.' };
}
