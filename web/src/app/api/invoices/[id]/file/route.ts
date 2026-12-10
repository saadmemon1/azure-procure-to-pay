import { getCurrentUser } from '@/lib/auth';
import { getBlob } from '@/lib/blob';
import { getInvoiceFile } from '@/lib/repo/invoice';

const TYPE = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const notFound = () => new Response('Not found', { status: 404 });

// The original invoice file. Finance: any invoice. Vendor: only its own, because the lookup runs as vendor_role
// and RLS hides other vendors' invoices. Everyone else, or no such invoice: 404 (no hint that it exists).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  const id = Number((await params).id);
  if (!me || (me.role !== 'finance' && me.role !== 'vendor') || !Number.isInteger(id)) return notFound();
  const f = await getInvoiceFile(me, id);
  if (!f) return notFound();
  const blob = await getBlob(f.blob_uri);
  const name = `${(f.invoice_number ?? `invoice-${id}`).replace(/[^\w.-]/g, '_')}.${f.source}`;
  return new Response(blob.body, {
    headers: { 'content-type': TYPE[f.source], 'content-disposition': `inline; filename="${name}"`, 'cache-control': 'private, no-store' },
  });
}
