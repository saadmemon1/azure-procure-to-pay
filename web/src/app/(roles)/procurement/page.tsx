import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { decidePr, errorMessage, listPrs, listRfqs } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../act';

async function decide(form: FormData) {
  'use server';
  const me = await requireRole('procurement');
  const decision = form.get('decision') === 'approved' ? 'approved' : 'rejected';
  await act('/procurement', () => decidePr(me, Number(form.get('pr')), decision));
}

export default async function ProcurementPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('procurement');
  const error = errorMessage((await searchParams).error);
  const [prs, rfqs] = await Promise.all([listPrs(me), listRfqs(me)]);
  // eslint-disable-next-line react-hooks/purity -- server component: rendered once per request
  const now = Date.now();

  return (
    <main className="page">
      <h1 className="h1">Procurement</h1>
      {error && <p className="error">{error}</p>}

      <section className="flex flex-col gap-2">
        <h2 className="h2">Requisition inbox</h2>
        <table className="tbl">
          <thead><tr><th>Number</th><th>Raised by</th><th>Lines</th><th>Required by</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {prs.map((p) => (
              <tr key={p.pr_id}>
                <td className="font-mono">{p.pr_number}</td><td>{p.requester}</td><td>{p.lines}</td>
                <td>{p.required_by.toISOString().slice(0, 10)}</td><td><span className={`chip chip-${p.status}`}>{p.status}</span></td>
                <td>
                  {p.status === 'submitted' && (
                    <form action={decide} className="flex gap-2">
                      <input type="hidden" name="pr" value={p.pr_id} />
                      <button name="decision" value="approved" className="btn">Approve</button>
                      <button name="decision" value="rejected" className="btn-ghost">Reject</button>
                    </form>
                  )}
                  {p.status === 'approved' && !p.rfq_id && <Link href={`/procurement/rfq/new?pr=${p.pr_id}`} className="link">Create RFQ</Link>}
                  {p.rfq_id && <Link href={`/procurement/rfq/${p.rfq_id}`} className="link">View RFQ</Link>}
                </td>
              </tr>
            ))}
            {!prs.length && <tr><td colSpan={6} className="muted">No requisitions.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="h2">RFQs</h2>
        <table className="tbl">
          <thead><tr><th>Number</th><th>Requisition</th><th>Closes</th><th>Bids</th></tr></thead>
          <tbody>
            {rfqs.map((r) => (
              <tr key={r.rfq_id}>
                <td><Link href={`/procurement/rfq/${r.rfq_id}`} className="link font-mono">{r.rfq_number}</Link></td>
                <td className="font-mono">{r.pr_number}</td><td>{formatPkt(r.closes_at)}</td>
                <td><span className="chip">{r.opened_at ? 'opened' : r.closes_at.getTime() > now ? 'sealed' : 'closed, not opened'}</span></td>
              </tr>
            ))}
            {!rfqs.length && <tr><td colSpan={4} className="muted">No RFQs.</td></tr>}
          </tbody>
        </table>
      </section>
    </main>
  );
}
