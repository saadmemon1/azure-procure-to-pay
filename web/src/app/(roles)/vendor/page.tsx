import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { errorMessage, vendorInbox } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';

export default async function VendorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('vendor');
  const error = errorMessage((await searchParams).error);
  const invites = await vendorInbox(me);
  // eslint-disable-next-line react-hooks/purity -- server component: rendered once per request
  const now = Date.now();

  return (
    <main className="page">
      <h1 className="h1">RFQ inbox</h1>
      <p><Link href="/vendor/deliveries" className="link">Deliveries: record a delivery challan</Link></p>
      {error && <p className="error">{error}</p>}
      <table className="tbl">
        <thead><tr><th>RFQ</th><th>Items</th><th>Closes</th><th>Your quotation</th><th></th></tr></thead>
        <tbody>
          {invites.map((i) => {
            const open = i.closesAt.getTime() > now;
            return (
              <tr key={i.inviteId}>
                <td className="font-mono">{i.rfqNumber}</td>
                <td>{i.lines.map((l) => `${l.itemCode} x ${l.quantity}`).join(', ')}</td>
                <td>{formatPkt(i.closesAt)}{!open && ' (closed)'}</td>
                <td>{i.submitted ? `${i.submitted.quotation_ref} rev ${i.submitted.revision}, ${formatPkt(i.submitted.submitted_at)}` : 'not submitted'}</td>
                <td>{open && <Link href={`/vendor/rfq/${i.inviteId}`} className="link">{i.submitted ? 'Revise' : 'Submit quotation'}</Link>}</td>
              </tr>
            );
          })}
          {!invites.length && <tr><td colSpan={5} className="muted">No invitations.</td></tr>}
        </tbody>
      </table>
    </main>
  );
}
