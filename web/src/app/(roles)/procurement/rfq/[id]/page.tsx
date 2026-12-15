import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { awardRfq, errorMessage, getPo, getRfq, openBids, rankRfq } from '@/lib/repo/sourcing';
import { pkr } from '@/lib/money';
import { formatPkt } from '@/lib/time';
import { SubmitButton } from '@/components/submit-button';
import { act } from '../../../act';

const left = (min: number) => (min >= 1440 ? `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h` : min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);

async function open(form: FormData) {
  'use server';
  const me = await requireRole('procurement');
  const id = Number(form.get('rfq'));
  await act(`/procurement/rfq/${id}`, () => openBids(me, id));
}

async function award(form: FormData) {
  'use server';
  const me = await requireRole('procurement');
  const id = Number(form.get('rfq'));
  await act(`/procurement/rfq/${id}`, async () => {
    await awardRfq(me, id, {
      perksJudgement: String(form.get('perks_judgement') ?? ''),
      quotationId: form.get('quotation') ? Number(form.get('quotation')) : undefined,
    });
  });
}

export default async function RfqPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireRole('procurement');
  const id = Number((await params).id);
  const error = errorMessage((await searchParams).error);
  const { rfq, award: awarded } = await getRfq(me, id);
  if (!rfq) notFound();
  const ranking = rfq.opened_at ? await rankRfq(me, id) : null;
  const po = awarded ? await getPo(me, awarded.po_id) : null;
  // ponytail: minutes left computed at render, no live countdown; refresh the page to update it.
  // eslint-disable-next-line react-hooks/purity -- server component: rendered once per request
  const minsLeft = Math.ceil((rfq.closes_at.getTime() - Date.now()) / 60_000);

  return (
    <main className="page">
      <div>
        <h1 className="h1">{rfq.rfq_number}</h1>
        <p className="mt-1 text-muted">For {rfq.pr_number}.{rfq.opened_at && ` Invited: ${rfq.vendors}`}</p>
      </div>
      {error && <p className="error">{error}</p>}

      {!rfq.opened_at && (
        <section className="card grid gap-8 p-6 md:grid-cols-2">
          <div className="flex flex-col items-start gap-4">
            <div>
              <p className="text-muted">Sealed until</p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">{formatPkt(rfq.closes_at)}</p>
              <p className="mt-1 text-muted">{minsLeft > 0 ? `${left(minsLeft)} left` : 'Deadline passed: the bids can be opened.'}</p>
            </div>
            <p className="max-w-[48ch] text-sm">Nobody, Procurement included, can read the quotations until the deadline passes and bids are opened.</p>
            <form action={open}>
              <input type="hidden" name="rfq" value={rfq.rfq_id} />
              <SubmitButton busy="Asking the database...">Open bids</SubmitButton>
            </form>
          </div>
          {/* ponytail: vendor names come joined with ", " (RFQ_SELECT); a name containing that would split in two */}
          <ul aria-label="Invited vendors, quotations hidden" className="flex flex-col justify-center gap-4">
            {rfq.vendors.split(', ').map((v) => (
              <li key={v} className="grid grid-cols-2 items-center gap-4 text-sm"><span>{v}</span><span aria-hidden className="redacted h-6" /></li>
            ))}
          </ul>
        </section>
      )}

      {ranking && (
        <section className="flex flex-col gap-3">
          <h2 className="h2">Ranking</h2>
          <p className="muted">Bids opened {formatPkt(rfq.opened_at!)} by {rfq.opened_by_name}.</p>
          <table className="tbl">
            <thead><tr><th>#</th><th>Vendor</th><th>Quote</th><th className="num">Goods</th><th className="num">Freight</th><th className="num">Landed</th><th className="num">Lead</th><th className="num">Fulfil</th><th>Terms</th><th>Perks</th></tr></thead>
            <tbody>
              {ranking.ranked.map((q) => (
                <tr key={q.quotationId} className={q.quotationId === ranking.winner?.quotationId ? 'font-medium' : ''}>
                  <td>{q.rank}</td><td className="md:whitespace-nowrap">{q.quotationId === ranking.winner?.quotationId ? <span className="marker">{q.vendorName}</span> : q.vendorName}</td><td className="font-mono">{q.quotationRef}</td>
                  <td className="num">{pkr(q.landedCost - q.freightCharge)}</td><td className="num">{pkr(q.freightCharge)}</td><td className="num">{pkr(q.landedCost)}</td>
                  <td className="num">{q.leadTimeDays} d</td><td className="num">{q.fulfilmentDays} d</td><td>{q.paymentTerms}</td><td>{q.perks}</td>
                </tr>
              ))}
              {!ranking.ranked.length && <tr><td colSpan={10} className="muted">No quotations were received.</td></tr>}
            </tbody>
          </table>
          <p className="card">{awarded?.rationale ?? ranking.rationale}</p>

          {!awarded && ranking.ranked.length > 0 && (
            <form action={award} className="card flex flex-col gap-3">
              <input type="hidden" name="rfq" value={rfq.rfq_id} />
              {ranking.needsPerksJudgement && (
                <fieldset className="flex flex-col gap-1 text-sm">
                  <legend className="mb-1 font-medium">Tied on cost and lead time: choose the winner on perks</legend>
                  {ranking.ranked.filter((q) => q.landedCost === ranking.ranked[0].landedCost && q.leadTimeDays === ranking.ranked[0].leadTimeDays).map((q) => (
                    <label key={q.quotationId} className="flex gap-2"><input type="radio" name="quotation" value={q.quotationId} required /> {q.vendorName}: {q.perks}</label>
                  ))}
                </fieldset>
              )}
              <label className="field">Perks judgement {ranking.needsPerksJudgement ? '(required)' : '(optional)'}
                <textarea name="perks_judgement" rows={2} className="input" required={ranking.needsPerksJudgement} />
              </label>
              <div><button className="btn">Award{ranking.winner ? ` to ${ranking.winner.vendorName}` : ''} and create PO</button></div>
            </form>
          )}
        </section>
      )}

      {po && (
        <section className="card flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="h2">Purchase order {po.poNumber}</h2>
            <a href={`/documents/po/${encodeURIComponent(po.poNumber)}`} target="_blank" className="link text-sm">View / download PO</a>
          </div>
          <p className="text-sm"><span className={`chip chip-${po.status} mr-2`}>{po.status.replace('_', ' ')}</span>{po.vendorName}, deliver by {po.deliveryDeadline.toISOString().slice(0, 10)}, {po.paymentTerms}</p>
          {awarded?.perks_judgement && <p className="muted">Perks judgement: {awarded.perks_judgement}</p>}
          <table className="tbl">
            <thead><tr><th>Item</th><th>Description</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.itemCode}>
                  <td className="font-mono">{l.itemCode}</td><td>{l.description}</td><td className="num">{l.quantity}</td>
                  <td className="num">{pkr(l.unitPrice)}</td><td className="num">{pkr(l.quantity * l.unitPrice)}</td>
                </tr>
              ))}
              <tr><td colSpan={4} className="text-right font-medium">Total (excl. sales tax)</td><td className="num font-semibold">{pkr(po.total)}</td></tr>
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
