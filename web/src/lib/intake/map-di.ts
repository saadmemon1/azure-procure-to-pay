import { parseAmount } from './parse-amount';
import type { BoundingRegion, ExtractedInvoice, ExtractedLine } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
const region = (f: any): BoundingRegion | null => (f?.boundingRegions?.[0] ? { page: f.boundingRegions[0].pageNumber, polygon: f.boundingRegions[0].polygon } : null);
const str = (f: any): string | null => f?.valueString ?? f?.valueDate ?? f?.content ?? null;
const num = (f: any): number | null => f?.valueCurrency?.amount ?? f?.valueNumber ?? parseAmount(f?.content ?? null);

export function mapDiResult(result: unknown): ExtractedInvoice {
  const r = result as any;
  const d = r?.documents?.[0]?.fields ?? {};
  const fieldRegions: Record<string, BoundingRegion> = {};
  const confs: number[] = [];
  const key = (name: string, f: any) => {
    if (!f) return;
    const reg = region(f);
    if (reg) fieldRegions[name] = reg;
    // ponytail: vendorTaxId (NTN) is display-only, the match never uses it; DI reads it at ~0.44, so it must not force review
    if (typeof f.confidence === 'number' && name !== 'vendorTaxId') confs.push(f.confidence);
  };

  const lines: ExtractedLine[] = (d.Items?.valueArray ?? []).map((it: any) => {
    const o = it.valueObject ?? {};
    // ponytail: code only from ProductCode (DI returns it for this layout); no regex fallback until a layout needs it.
    const line = { itemCode: str(o.ProductCode), description: str(o.Description), quantity: num(o.Quantity), unitPrice: num(o.UnitPrice), amount: num(o.Amount),
      confidence: it.confidence ?? null, region: region(it) ?? region(o.ProductCode) ?? region(o.Description),
      cellRegions: { quantity: region(o.Quantity) ?? undefined, unitPrice: region(o.UnitPrice) ?? undefined, amount: region(o.Amount) ?? undefined, itemCode: region(o.ProductCode) ?? undefined } };
    if (line.confidence !== null) confs.push(line.confidence);
    return line;
  });

  const ibanField = (d.PaymentDetails?.valueArray ?? []).map((p: any) => p.valueObject?.IBAN).find(Boolean);
  const iban = str(ibanField) ?? (r?.content ?? '').match(/PK\d{2}\s?[A-Z]{4}(\s?\d{4}){4}/)?.[0] ?? null;

  for (const [name, f] of Object.entries({ invoiceNumber: d.InvoiceId, invoiceDate: d.InvoiceDate, poNumber: d.PurchaseOrder, vendorTaxId: d.VendorTaxId, iban: ibanField, subtotal: d.SubTotal, taxAmount: d.TotalTax, total: d.InvoiceTotal })) key(name, f);

  return {
    source: 'pdf', invoiceNumber: str(d.InvoiceId), invoiceDate: str(d.InvoiceDate), poNumber: str(d.PurchaseOrder), vendorTaxId: str(d.VendorTaxId), iban, lines,
    subtotal: num(d.SubTotal), taxAmount: num(d.TotalTax), total: num(d.InvoiceTotal),
    minConfidence: confs.length ? Math.min(...confs) : null, fieldRegions,
  };
}
