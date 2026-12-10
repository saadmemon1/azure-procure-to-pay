import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { mapDiResult } from '@/lib/intake/map-di';
import type { Finding } from '@/lib/match';
import { cellHighlights, highlightsFor, summarySentence, vendorReasons } from '@/lib/review';

const extracted = mapDiResult(JSON.parse(readFileSync('test/fixtures/di-inv-kpp-8831.json', 'utf8')));
// scenario 1 as matchInvoice writes it (see match.test.ts 'scenario 1 holds')
const s1: Finding[] = [
  { check: 'qty_over_accepted', severity: 'major', itemCode: 'NB-MUG-350W', expected: '12', actual: '16', message: 'Billed 16, only 12 accepted and not yet invoiced' },
  { check: 'price_above_po', severity: 'major', itemCode: 'NB-MUG-350W', expected: '450.00', actual: '470.00', message: 'Price 4.44% above PO' },
];
const f = (check: Finding['check'], o: Partial<Finding> = {}): Finding => ({ check, severity: 'review', expected: '', actual: '', message: 'internal detail', ...o });

describe('review', () => {
  it('highlights scenario 1 qty and price findings on page 1', () => {
    const h = highlightsFor(s1, extracted);
    const cells = extracted.lines[0].cellRegions!;
    expect(h).toEqual([
      { page: 1, polygon: cells.quantity!.polygon, reason: s1[0].message, findingIndex: 0 },
      { page: 1, polygon: cells.unitPrice!.polygon, reason: s1[1].message, findingIndex: 1 },
    ]);
    expect(h[0].polygon).not.toEqual(extracted.lines[0].region!.polygon); // the cell, not the whole line
  });
  it('highlights fall back to the line region for old extractions without cellRegions', () => {
    const old = { ...extracted, lines: extracted.lines.map((l) => ({ ...l, cellRegions: undefined })) };
    expect(highlightsFor(s1, old).map((x) => x.polygon)).toEqual([old.lines[0].region!.polygon, old.lines[0].region!.polygon]);
  });
  it('invoice-level findings use field regions', () => {
    const h = highlightsFor([f('tax'), f('po_unknown'), f('low_confidence')], extracted);
    expect(h.map((x) => [x.polygon, x.findingIndex])).toEqual([[extracted.fieldRegions.taxAmount.polygon, 0], [extracted.fieldRegions.poNumber.polygon, 1]]);
  });
  it('cellHighlights marks po unit_price and grn accepted', () => {
    expect(cellHighlights(s1)).toEqual([
      { doc: 'grn', itemCode: 'NB-MUG-350W', column: 'accepted' },
      { doc: 'po', itemCode: 'NB-MUG-350W', column: 'unit_price' },
    ]);
  });
  it('summary sentence for scenario 1', () => {
    expect(summarySentence(s1)).toBe('Billed 16 units but 12 were accepted; unit price PKR 470.00 vs PO PKR 450.00 (+4.44%)');
  });
});

describe('vendorReasons', () => {
  it('hidden checks never leak specifics', () => {
    const r = vendorReasons([
      f('iban_mismatch', { severity: 'critical', expected: 'IBAN on file', actual: 'a different IBAN' }),
      f('bank_recently_changed', { severity: 'critical', actual: '2026-12-08' }),
      f('dc_grn_mismatch', { severity: 'major', itemCode: 'NB-MUG-350W', expected: '12', actual: '16' }),
      f('po_quote_mismatch', { severity: 'major', expected: '440.00', actual: '450.00' }),
      f('price_within_tolerance', { severity: 'minor', expected: '450.00', actual: '456.75' }),
      f('something_new' as Finding['check']),
    ]);
    expect(r).toEqual(['Payment details are being verified by Finance.', 'Under review by Finance.']);
  });
  it('po_unknown and po_vendor_mismatch read the same', () => {
    expect(vendorReasons([f('po_unknown', { actual: 'PO-2026-0101' })])).toEqual(vendorReasons([f('po_vendor_mismatch', { expected: 'vendor 1', actual: 'vendor 2' })]));
    expect(vendorReasons([f('po_unknown')])).toEqual(["The PO number doesn't match any of your purchase orders."]);
  });
  it('qty text names billed and accepted', () => {
    expect(vendorReasons(s1)).toEqual([
      'Billed 16, but 12 were received and accepted so far. Send a credit note or a revised invoice for the difference.',
      'Unit price PKR 470.00 is above the PO price PKR 450.00.',
    ]);
  });
  it('short delivery and item code', () => {
    expect(vendorReasons([f('dc_grn_mismatch', { severity: 'minor' }), f('item_unknown', { itemCode: 'NB-XYZ' }), f('arithmetic'), f('tax')])).toEqual([
      'We received fewer units than your delivery challan shows.', "Item code NB-XYZ isn't on the PO.", "Tax or totals don't add up.",
    ]);
  });
});
