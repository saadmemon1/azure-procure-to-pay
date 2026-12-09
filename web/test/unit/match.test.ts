import { describe, it, expect } from 'vitest';
import { matchInvoice, type MatchInput } from '@/lib/match';
import type { ExtractedInvoice } from '@/lib/intake/types';

const inv = (qty: number, price: number, o: Partial<ExtractedInvoice> = {}): ExtractedInvoice => {
  const sub = qty * price, tax = Math.round(sub * 18) / 100;
  return { source: 'xlsx', invoiceNumber: 'INV-KPP-8831', invoiceDate: '2026-07-24', poNumber: 'PO-2026-0155', vendorTaxId: null, iban: null,
    lines: [{ itemCode: 'NB-MUG-350W', description: null, quantity: qty, unitPrice: price, amount: sub, confidence: null, region: null }],
    subtotal: sub, taxAmount: tax, total: sub + tax, minConfidence: null, fieldRegions: {}, ...o };
};
const base = (o: Partial<MatchInput> = {}): MatchInput => ({
  invoice: inv(16, 450), vendorId: 1,
  po: { poNumber: 'PO-2026-0155', vendorId: 1, lines: [{ itemCode: 'NB-MUG-350W', quantity: 16, unitPrice: 450 }] },
  acceptedQty: { 'NB-MUG-350W': 16 }, previouslyInvoicedQty: {}, dcQty: { 'NB-MUG-350W': 16 },
  vendorBank: { ibanMatches: true, validFrom: new Date('2026-01-01') }, awardedUnitPrice: { 'NB-MUG-350W': 450 },
  existingInvoiceNumbers: [], settings: { priceTolerancePct: 2, qtyOverbillTolerance: 0, bankChangeWindowDays: 7, minOcrConfidence: 0.8, salesTaxPct: 18 },
  now: new Date('2026-07-24'), ...o,
});
const checks = (r: ReturnType<typeof matchInvoice>) => r.findings.map((f) => f.check);

describe('matchInvoice', () => {
  it('scenario 1 holds', () => {
    const r = matchInvoice(base({ invoice: inv(16, 470), acceptedQty: { 'NB-MUG-350W': 12 } }));
    expect(r.findings).toContainEqual(expect.objectContaining({ check: 'qty_over_accepted', expected: '12', actual: '16' }));
    expect(r.findings).toContainEqual(expect.objectContaining({ check: 'price_above_po', expected: '450.00', actual: '470.00' }));
    expect([r.outcome, r.expectedPayable, r.invoiced, r.overbilled]).toEqual(['hold', 6372, 8873.6, 2501.6]);
  });
  it('clean invoice auto-approves', () => {
    const r = matchInvoice(base());
    expect([r.outcome, r.findings.length, r.overbilled]).toEqual(['auto_approve', 0, 0]);
  });
  it('price +1.5% is minor and auto-approves', () => {
    const r = matchInvoice(base({ invoice: inv(16, 456.75) }));
    expect(checks(r)).toEqual(['price_within_tolerance']);
    expect(r.outcome).toBe('auto_approve');
  });
  it('duplicate invoice number blocks', () => {
    const r = matchInvoice(base({ existingInvoiceNumbers: ['INV-KPP-8831'] }));
    expect([r.outcome, checks(r)]).toEqual(['block', ['duplicate']]);
  });
  it('iban mismatch blocks', () => {
    const r = matchInvoice(base({ vendorBank: { ibanMatches: false, validFrom: new Date('2026-01-01') } }));
    expect([r.outcome, checks(r)]).toEqual(['block', ['iban_mismatch']]);
  });
  it('bank changed 3 days ago blocks', () => {
    const r = matchInvoice(base({ vendorBank: { ibanMatches: true, validFrom: new Date('2026-07-21') } }));
    expect([r.outcome, checks(r)]).toEqual(['block', ['bank_recently_changed']]);
  });
  it('missing PO routes to human review', () => {
    const r = matchInvoice(base({ invoice: inv(16, 450, { poNumber: null }), po: null }));
    expect([r.outcome, checks(r)]).toEqual(['human_review', ['po_missing']]);
  });
  it('unknown PO routes to human review', () => {
    const r = matchInvoice(base({ po: null }));
    expect([r.outcome, checks(r)]).toEqual(['human_review', ['po_unknown']]);
  });
  it('unknown item code routes to human review', () => {
    const i = inv(16, 450); i.lines[0].itemCode = 'NB-XXX';
    const r = matchInvoice(base({ invoice: i }));
    expect([r.outcome, checks(r)]).toEqual(['human_review', ['item_unknown']]);
  });
  it('low confidence routes to human review', () => {
    const r = matchInvoice(base({ invoice: inv(16, 450, { minConfidence: 0.7 }) }));
    expect([r.outcome, checks(r)]).toEqual(['human_review', ['low_confidence']]);
  });
  it('batch 2 invoice for remaining 4 auto-approves', () => {
    const r = matchInvoice(base({ invoice: inv(4, 450), previouslyInvoicedQty: { 'NB-MUG-350W': 12 } }));
    expect([r.outcome, r.expectedPayable]).toEqual(['auto_approve', 2124]);
  });
  it('dc and grn disagree is minor', () => {
    const r = matchInvoice(base({ dcQty: { 'NB-MUG-350W': 18 } }));
    expect([r.outcome, checks(r)]).toEqual(['auto_approve', ['dc_grn_mismatch']]);
  });
  it('po price differs from awarded quote is major', () => {
    const r = matchInvoice(base({ awardedUnitPrice: { 'NB-MUG-350W': 440 } }));
    expect([r.outcome, checks(r)]).toEqual(['hold', ['po_quote_mismatch']]);
  });
  it('re-billing already invoiced qty is major', () => {
    const r = matchInvoice(base({ invoice: inv(12, 450), acceptedQty: { 'NB-MUG-350W': 12 }, dcQty: { 'NB-MUG-350W': 12 }, previouslyInvoicedQty: { 'NB-MUG-350W': 12 } }));
    expect([r.outcome, checks(r), r.expectedPayable]).toEqual(['hold', ['qty_over_accepted'], 0]);
  });
  it('arithmetic off by more than 1 PKR is major', () => {
    const r = matchInvoice(base({ invoice: inv(16, 450, { total: 8500 }) }));
    expect([r.outcome, checks(r)]).toEqual(['hold', ['arithmetic']]);
  });
});
