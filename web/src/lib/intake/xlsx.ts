import ExcelJS from 'exceljs';
import { parseAmount } from './parse-amount';
import type { ExtractedInvoice } from './types';

// Template (scenarios/generate.py): label/value rows at the top, blank row, then an "Item Code" header and lines.
export async function parseInvoiceXlsx(buf: Buffer): Promise<ExtractedInvoice> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const cell = (r: number, c: number) => {
    const v = ws.getRow(r).getCell(c).value;
    const s = v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : String(v).trim();
    return s;
  };
  const head: Record<string, string> = {};
  let hdr = 0;
  for (let r = 1; r <= ws.rowCount; r++) {
    if (cell(r, 1) === 'Item Code') { hdr = r; break; }
    if (cell(r, 1)) head[cell(r, 1)] = cell(r, 2);
  }
  const lines = [];
  for (let r = hdr + 1; hdr && r <= ws.rowCount; r++) {
    if (!cell(r, 1)) continue;
    lines.push({ itemCode: cell(r, 1), description: cell(r, 2) || null, quantity: parseAmount(cell(r, 3)), unitPrice: parseAmount(cell(r, 4)), amount: parseAmount(cell(r, 5)), confidence: null, region: null });
  }
  return {
    source: 'xlsx', invoiceNumber: head['Invoice Number'] || null, invoiceDate: head['Invoice Date'] || null, poNumber: head['PO Number'] || null,
    vendorTaxId: head['Vendor NTN'] || null, iban: head['IBAN'] || null, lines,
    subtotal: parseAmount(head['Subtotal'] ?? ''), taxAmount: parseAmount(head['Sales Tax'] ?? ''), total: parseAmount(head['Total'] ?? ''),
    minConfidence: null, fieldRegions: {},
  };
}
