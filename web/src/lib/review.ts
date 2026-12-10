// Findings -> what people see: OCR highlights and the summary for Finance's match review, plain reasons for the vendor.
// Pure functions, all text from code (no LLM).
import type { BoundingRegion, ExtractedInvoice, ExtractedLine } from '@/lib/intake/types';
import type { CheckType, Finding } from '@/lib/match';
import { pkr } from '@/lib/money';
import type { DocKind } from '@/lib/repo/fulfilment';

// discrepancies row (getInvoice) -> Finding
export const toFinding = (d: { check_type: string; severity: string; item_code: string | null; expected: string | null; actual: string | null; message: string }): Finding =>
  ({ check: d.check_type as CheckType, severity: d.severity as Finding['severity'], itemCode: d.item_code ?? undefined, expected: d.expected ?? '', actual: d.actual ?? '', message: d.message });

const SEVERITY_RANK: Finding['severity'][] = ['critical', 'review', 'major', 'minor'];
// money-valued expected/actual (shown as PKR); the rest are quantities, codes or dates
export const MONEY_CHECKS: CheckType[] = ['price_above_po', 'price_within_tolerance', 'arithmetic', 'tax', 'po_quote_mismatch'];
export const showFindingValue = (check: string, v: string | null) =>
  (MONEY_CHECKS.includes(check as CheckType) && v && !Number.isNaN(Number(v)) ? pkr(Number(v)) : v ?? '');
export const bySeverity = (fs: Finding[]) => [...fs].sort((a, b) => SEVERITY_RANK.indexOf(a.severity) - SEVERITY_RANK.indexOf(b.severity));

// Which invoice cell / field each check points at.
export const CELL: Partial<Record<CheckType, keyof NonNullable<ExtractedLine['cellRegions']>>> = {
  qty_over_accepted: 'quantity', price_above_po: 'unitPrice', price_within_tolerance: 'unitPrice', item_unknown: 'itemCode',
};
const FIELD: Partial<Record<CheckType, string>> = {
  po_unknown: 'poNumber', po_vendor_mismatch: 'poNumber', tax: 'taxAmount', iban_mismatch: 'iban', bank_recently_changed: 'iban', duplicate: 'invoiceNumber',
};

export type Highlight = { page: number; polygon: number[]; reason: string; findingIndex: number };
export function highlightsFor(findings: Finding[], extracted: ExtractedInvoice): Highlight[] {
  const out: Highlight[] = [];
  findings.forEach((f, i) => {
    let r: BoundingRegion | null | undefined;
    const cell = CELL[f.check];
    if (cell) {
      const line = extracted.lines.find((l) => l.itemCode === (f.itemCode ?? null));
      r = line?.cellRegions?.[cell] ?? line?.region; // stored extractions before Task 17 have no cellRegions
    } else if (f.check === 'arithmetic') {
      // two arithmetic checks: subtotal vs lines (actual = subtotal) and total vs subtotal + tax (actual = total)
      r = extracted.fieldRegions[Number(f.actual) === extracted.subtotal ? 'subtotal' : 'total'];
    } else if (FIELD[f.check]) r = extracted.fieldRegions?.[FIELD[f.check]!];
    if (r) out.push({ page: r.page, polygon: r.polygon, reason: f.message, findingIndex: i });
  });
  return out;
}

// Which of our own documents disagrees with the invoice: the match review's right-hand tab for a finding.
export const findingDoc = (check: CheckType): DocKind | null =>
  check === 'qty_over_accepted' ? 'grn' : check === 'dc_grn_mismatch' ? 'dc' : /^(po|price)_/.test(check) ? 'po' : null;

// The data-cell (components/docs.tsx) each check points at, with a one-line explanation built from the finding.
export type CellHighlight = { doc: DocKind; cell: string; findingIndex: number; explanation: string };
const DOC_COLUMN: Partial<Record<CheckType, string>> = {
  qty_over_accepted: 'accepted', price_above_po: 'unit_price', price_within_tolerance: 'unit_price', po_quote_mismatch: 'unit_price', dc_grn_mismatch: 'qty',
};
function explain(f: Finding, o: { tolerancePct?: number | null; grnNumbers?: string[] }): string {
  const e = Number(f.expected), a = Number(f.actual);
  switch (f.check) {
    case 'price_above_po': case 'price_within_tolerance':
      return `PO price ${pkr(e)}; invoice ${pkr(a)} (+${(((a - e) / e) * 100).toFixed(2)}%${o.tolerancePct != null ? `, tolerance ${o.tolerancePct}%` : ''})`;
    case 'po_quote_mismatch': return `Awarded quotation ${pkr(e)}; PO ${pkr(a)}`;
    case 'qty_over_accepted': return `${o.grnNumbers?.join(', ') || 'GRN'} accepted ${f.expected} not yet invoiced; invoice bills ${f.actual}`;
    case 'dc_grn_mismatch': return `DC dispatched ${f.expected}; GRN ${f.severity === 'minor' ? 'received' : 'accepted'} ${f.actual}`;
    default: return f.message;
  }
}
export function cellHighlights(findings: Finding[], o: { tolerancePct?: number | null; grnNumbers?: string[] } = {}): CellHighlight[] {
  return findings.flatMap((f, i) => {
    const doc = findingDoc(f.check), col = DOC_COLUMN[f.check];
    const cell = col && f.itemCode ? `${doc}:${f.itemCode}:${col}` : f.check === 'po_vendor_mismatch' ? 'po:po_number' : null;
    return doc && cell ? [{ doc, cell, findingIndex: i, explanation: explain(f, o) }] : [];
  });
}

export function summarySentence(findings: Finding[]): string {
  if (!findings.length) return 'Clean match: no findings.';
  const parts = findings.map((f) => {
    if (f.check === 'qty_over_accepted') return `billed ${f.actual} units but ${f.expected} were accepted`;
    if (f.check === 'price_above_po' || f.check === 'price_within_tolerance') {
      const pct = ((Number(f.actual) - Number(f.expected)) / Number(f.expected)) * 100;
      return `unit price ${pkr(Number(f.actual))} vs PO ${pkr(Number(f.expected))} (+${pct.toFixed(2)}%)`;
    }
    return f.message.charAt(0).toLowerCase() + f.message.slice(1);
  });
  const s = [...new Set(parts)].join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// What a vendor may read about its own invoice. Static text only: nothing from Finance's notes or approvals.reason,
// and the fraud checks stay generic so a vendor can't probe what tripped them.
const PAYMENT = 'Payment details are being verified by Finance.';
const REVIEW = 'Under review by Finance.';
export function vendorReasons(findings: Pick<Finding, 'check' | 'severity' | 'itemCode' | 'expected' | 'actual'>[]): string[] {
  const out = findings.map((f): string | null => {
    switch (f.check) {
      case 'unreadable': return "We couldn't read your invoice clearly. Re-upload a clearer PDF, or use the Excel template.";
      case 'po_missing': return 'No PO number found on the invoice. Add it and resubmit.';
      case 'po_unknown': case 'po_vendor_mismatch': return "The PO number doesn't match any of your purchase orders."; // same text: never confirm another vendor's PO exists
      case 'item_unknown': return `Item code ${f.itemCode ?? '(blank)'} isn't on the PO.`;
      case 'low_confidence': return 'Some fields were hard to read; Finance is checking them by hand.';
      case 'qty_over_accepted': return `Billed ${f.actual}, but ${f.expected} were received and accepted so far. Send a credit note or a revised invoice for the difference.`;
      case 'price_above_po': return `Unit price ${pkr(Number(f.actual))} is above the PO price ${pkr(Number(f.expected))}.`;
      case 'arithmetic': case 'tax': return "Tax or totals don't add up.";
      case 'duplicate': return 'This invoice number was already submitted and processed.';
      case 'price_within_tolerance': return null;
      case 'iban_mismatch': case 'bank_recently_changed': return PAYMENT;
      case 'dc_grn_mismatch': return f.severity === 'minor' ? 'We received fewer units than your delivery challan shows.' : REVIEW;
      default: return REVIEW; // po_quote_mismatch and any check added later
    }
  });
  return [...new Set(out.filter((s): s is string => s !== null))];
}
