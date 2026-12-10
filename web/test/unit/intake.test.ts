import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAmount } from '@/lib/intake/parse-amount';
import { parseInvoiceXlsx } from '@/lib/intake/xlsx';
import { mapDiResult } from '@/lib/intake/map-di';

const xlsx = (n: string) => readFileSync(`../scenarios/out/xlsx/${n}`);

describe('intake', () => {
  it('parseAmount handles PKR formats', () => {
    expect(parseAmount('PKR 7,520.00')).toBe(7520);
    expect(parseAmount('Rs. 450')).toBe(450);
    expect(parseAmount('1,353.60')).toBe(1353.6);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
  it('xlsx template parses scenario 02', async () => {
    const r = await parseInvoiceXlsx(xlsx('s02_INV-ZG-2207.xlsx'));
    expect(r).toMatchObject({ source: 'xlsx', invoiceNumber: 'INV-ZG-2207', invoiceDate: '2026-06-13', poNumber: 'PO-2026-0101', vendorTaxId: '3901822-7', iban: 'PK52SPCB0000771200345567', subtotal: 10000, taxAmount: 1800, total: 11800 });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ itemCode: 'NB-NBK-A5', quantity: 40, unitPrice: 250, amount: 10000 });
  });
  it('xlsx missing PO number gives null poNumber', async () => {
    expect((await parseInvoiceXlsx(xlsx('s05_INV-AN-0457.xlsx'))).poNumber).toBeNull();
  });
  it('mapDiResult maps INV-KPP-8831 fixture', () => {
    const r = mapDiResult(JSON.parse(readFileSync('test/fixtures/di-inv-kpp-8831.json', 'utf8')));
    expect(r).toMatchObject({ source: 'pdf', invoiceNumber: 'INV-KPP-8831', poNumber: 'PO-2026-0155', total: 8873.6 });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ itemCode: 'NB-MUG-350W', quantity: 16, unitPrice: 470 });
    expect(r.iban).toMatch(/^PK36 ?MEZN/);
    expect(r.minConfidence).not.toBeNull();
    expect(r.lines.every((l) => l.region)).toBe(true);
    expect(r.lines[0].cellRegions).toMatchObject({ quantity: { page: 1 }, unitPrice: { page: 1 }, amount: { page: 1 }, itemCode: { page: 1 } });
  });
});
