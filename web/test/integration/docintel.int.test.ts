import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeInvoicePdf } from '@/lib/intake/pdf';

describe.runIf(process.env.INTEGRATION)('document intelligence', () => {
  it.each([
    ['07_INV-KPP-8831.pdf', 'PO-2026-0155'],
    ['s03_INV-ZG-3318.pdf', 'PO-2026-0102'],
    ['s05_INV-AN-0457.pdf', null],
  ])('%s', async (file, po) => {
    const r = await analyzeInvoicePdf(readFileSync(`../scenarios/out/pdf/${file}`));
    console.log(file, JSON.stringify({ po: r.poNumber, codes: r.lines.map((l) => l.itemCode), iban: r.iban, tax: r.vendorTaxId, total: r.total, min: r.minConfidence }));
    expect(r.poNumber).toBe(po);
    expect(r.minConfidence).toBeGreaterThanOrEqual(0.8); // clean specimen PDFs must not fall into human review
  });
});
