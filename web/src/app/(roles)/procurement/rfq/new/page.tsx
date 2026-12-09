import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { createRfq, errorMessage, listPrs, listVendors } from '@/lib/repo/sourcing';
import { act } from '../../../act';

async function create(form: FormData) {
  'use server';
  const me = await requireRole('procurement');
  const prId = Number(form.get('pr'));
  await act(`/procurement/rfq/new?pr=${prId}`, async () => {
    const { rfqId } = await createRfq(me, {
      prId, vendorIds: form.getAll('vendor').map(Number), closesAtPkt: String(form.get('closes_at') ?? ''),
    });
    return `/procurement/rfq/${rfqId}`;
  });
}

export default async function NewRfqPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('procurement');
  const sp = await searchParams;
  const error = errorMessage(sp.error);
  const [prs, vendors] = await Promise.all([listPrs(me), listVendors(me)]);
  const pr = prs.find((p) => p.pr_id === Number(sp.pr));
  if (!pr) notFound();
  // default deadline: 15 minutes from now, as PKT wall time (UTC+5) for the datetime-local input
  // eslint-disable-next-line react-hooks/purity -- server component: rendered once per request
  const defaultClose = new Date(Date.now() + 5 * 3600_000 + 15 * 60_000).toISOString().slice(0, 16);

  return (
    <main className="page">
      <h1 className="h1">New RFQ for <span className="font-mono">{pr.pr_number}</span></h1>
      {error && <p className="error">{error}</p>}
      <p className="muted">{pr.lines} · required by {pr.required_by.toISOString().slice(0, 10)}</p>
      <form action={create} className="card flex flex-col gap-4">
        <input type="hidden" name="pr" value={pr.pr_id} />
        <fieldset className="flex flex-col gap-1">
          <legend className="h2 mb-1">Invite vendors (at least 3)</legend>
          {vendors.map((v) => (
            <label key={v.vendor_id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="vendor" value={v.vendor_id} defaultChecked /> {v.name}
            </label>
          ))}
        </fieldset>
        <label className="field w-64">Closing deadline (PKT, Asia/Karachi)
          <input name="closes_at" type="datetime-local" required defaultValue={defaultClose} className="input" />
        </label>
        <p className="muted">Award rule printed on the RFQ: lowest total landed cost (goods + freight, excl. sales tax); ties broken by shorter lead time, then perks.</p>
        <div><button className="btn">Issue RFQ</button></div>
      </form>
    </main>
  );
}
