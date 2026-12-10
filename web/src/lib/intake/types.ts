export type BoundingRegion = { page: number; polygon: number[] };
export type ExtractedLine = { itemCode: string | null; description: string | null; quantity: number | null; unitPrice: number | null; amount: number | null; confidence: number | null; region: BoundingRegion | null;
  // per-cell boxes (PDF only); invoices stored before Task 17 lack them, so readers fall back to region
  cellRegions?: { quantity?: BoundingRegion; unitPrice?: BoundingRegion; amount?: BoundingRegion; itemCode?: BoundingRegion } };
export type ExtractedInvoice = { source: 'pdf' | 'xlsx'; invoiceNumber: string | null; invoiceDate: string | null; poNumber: string | null; vendorTaxId: string | null; iban: string | null; lines: ExtractedLine[]; subtotal: number | null; taxAmount: number | null; total: number | null; minConfidence: number | null; fieldRegions: Record<string, BoundingRegion> };
