import type { ExtractedInvoice } from '@/lib/intake/types';

export type Settings = { priceTolerancePct: number; qtyOverbillTolerance: number; bankChangeWindowDays: number; minOcrConfidence: number; salesTaxPct: number };
export type MatchInput = { invoice: ExtractedInvoice; vendorId: number; po: { poNumber: string; vendorId: number; lines: { itemCode: string; quantity: number; unitPrice: number }[] } | null; acceptedQty: Record<string, number>; receivedQty: Record<string, number>; previouslyInvoicedQty: Record<string, number>; dcQty: Record<string, number>; vendorBank: { ibanMatches: boolean; validFrom: Date } | null; awardedUnitPrice: Record<string, number> | null; existingInvoiceNumbers: string[]; settings: Settings; now: Date };
export type CheckType = 'unreadable' | 'po_missing' | 'po_unknown' | 'po_vendor_mismatch' | 'item_unknown' | 'low_confidence' | 'qty_over_accepted' | 'price_above_po' | 'price_within_tolerance' | 'arithmetic' | 'tax' | 'duplicate' | 'iban_mismatch' | 'bank_recently_changed' | 'dc_grn_mismatch' | 'po_quote_mismatch';
export type Finding = { check: CheckType; severity: 'minor' | 'major' | 'critical' | 'review'; itemCode?: string; expected: string; actual: string; message: string };
export type MatchResult = { outcome: 'auto_approve' | 'hold' | 'block' | 'human_review'; findings: Finding[]; expectedPayable: number; invoiced: number; overbilled: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
const f2 = (n: number) => n.toFixed(2);

export function matchInvoice({ invoice, vendorId, po, acceptedQty, receivedQty, previouslyInvoicedQty, dcQty, vendorBank, awardedUnitPrice, existingInvoiceNumbers, settings: s, now }: MatchInput): MatchResult {
  const findings: Finding[] = [];
  const add = (check: CheckType, severity: Finding['severity'], expected: string, actual: string, message: string, itemCode?: string) =>
    findings.push({ check, severity, itemCode, expected, actual, message });
  const tax = s.salesTaxPct / 100;
  let expectedPayable = 0;

  if (invoice.lines.length === 0 || invoice.total == null || !invoice.invoiceNumber)
    add('unreadable', 'review', 'readable invoice', 'no lines, total or invoice number', 'Invoice could not be read');
  if (invoice.minConfidence != null && invoice.minConfidence < s.minOcrConfidence)
    add('low_confidence', 'review', `>= ${s.minOcrConfidence}`, String(invoice.minConfidence), 'OCR confidence below minimum');
  if (!invoice.poNumber) add('po_missing', 'review', 'a PO number', 'none', 'No PO number, no match');
  else if (!po) add('po_unknown', 'review', 'a known PO', invoice.poNumber, 'PO number not found');
  else if (po.vendorId !== vendorId) add('po_vendor_mismatch', 'review', `vendor ${vendorId}`, `vendor ${po.vendorId}`, 'PO belongs to another vendor'); // ponytail: plan gives no severity; review chosen

  if (po) for (const l of invoice.lines) {
    const pl = po.lines.find((p) => p.itemCode === l.itemCode);
    if (!pl || l.itemCode == null) { add('item_unknown', 'review', 'a PO item code', l.itemCode ?? 'none', 'Item code not on PO', l.itemCode ?? undefined); continue; }
    const code = pl.itemCode, qty = l.quantity ?? 0, price = l.unitPrice ?? 0;
    const avail = Math.max(0, (acceptedQty[code] ?? 0) - (previouslyInvoicedQty[code] ?? 0));
    expectedPayable += Math.min(qty, avail) * pl.unitPrice * (1 + tax);
    if (qty > avail + s.qtyOverbillTolerance) add('qty_over_accepted', 'major', String(avail), String(qty), `Billed ${qty}, only ${avail} accepted and not yet invoiced`, code);
    const pct = ((price - pl.unitPrice) / pl.unitPrice) * 100;
    if (pct > s.priceTolerancePct) add('price_above_po', 'major', f2(pl.unitPrice), f2(price), `Price ${r2(pct)}% above PO`, code);
    else if (pct > 0) add('price_within_tolerance', 'minor', f2(pl.unitPrice), f2(price), `Price ${r2(pct)}% above PO, within tolerance`, code);
    // DCs are optional (a GRN may cite none): no DC filed for the item, no DC check
    if (code in dcQty) {
      const dc = dcQty[code], acc = acceptedQty[code] ?? 0, rec = receivedQty[code] ?? 0;
      if (acc > dc) add('dc_grn_mismatch', 'major', String(dc), String(acc), 'GRN accepts more than the vendor dispatched: check for a receiving error or an inflated GRN', code);
      else if (dc > rec) add('dc_grn_mismatch', 'minor', String(dc), String(rec), 'Short delivery against the DC; GRN is authoritative', code);
    }
    const aw = awardedUnitPrice?.[code];
    if (aw != null && r2(aw) !== r2(pl.unitPrice)) add('po_quote_mismatch', 'major', f2(aw), f2(pl.unitPrice), 'PO price differs from awarded quotation', code);
  }

  const lineSum = invoice.lines.reduce((t, l) => t + (l.quantity ?? 0) * (l.unitPrice ?? 0), 0);
  const sub = invoice.subtotal ?? lineSum;
  if (Math.abs(sub - lineSum) > 1) add('arithmetic', 'major', f2(lineSum), f2(sub), 'Subtotal does not equal the lines');
  if (invoice.taxAmount != null && Math.abs(sub * tax - invoice.taxAmount) > 1) add('tax', 'major', f2(sub * tax), f2(invoice.taxAmount), 'Tax is not the configured rate on the subtotal');
  if (invoice.total != null && invoice.taxAmount != null && Math.abs(sub + invoice.taxAmount - invoice.total) > 1)
    add('arithmetic', 'major', f2(sub + invoice.taxAmount), f2(invoice.total), 'Total is not subtotal plus tax');

  if (invoice.invoiceNumber && existingInvoiceNumbers.includes(invoice.invoiceNumber)) add('duplicate', 'critical', 'a new invoice number', invoice.invoiceNumber, 'Duplicate invoice number for this vendor');
  // the IBAN itself stays out of findings: discrepancies is not a masked table
  if (vendorBank?.ibanMatches === false) add('iban_mismatch', 'critical', 'IBAN on file', 'a different IBAN', 'Invoice IBAN differs from the vendor bank record');
  if (vendorBank && now.getTime() - vendorBank.validFrom.getTime() < s.bankChangeWindowDays * 864e5)
    add('bank_recently_changed', 'critical', `unchanged for ${s.bankChangeWindowDays} days`, vendorBank.validFrom.toISOString().slice(0, 10), 'Vendor bank record changed recently');

  const has = (sev: Finding['severity']) => findings.some((f) => f.severity === sev);
  const outcome = has('critical') ? 'block' : has('review') ? 'human_review' : has('major') ? 'hold' : 'auto_approve';
  const invoiced = invoice.total ?? 0;
  expectedPayable = r2(expectedPayable);
  return { outcome, findings, expectedPayable, invoiced, overbilled: po ? r2(Math.max(0, invoiced - expectedPayable)) : 0 };
}
