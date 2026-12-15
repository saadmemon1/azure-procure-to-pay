import { requireRole } from '@/lib/auth';
import { openPos, recordDispatch } from '@/lib/repo/fulfilment';
import { errorMessage } from '@/lib/repo/sourcing';
import { act } from '../../act';

async function dispatch(form: FormData) {
  'use server';
  const me = await requireRole('vendor');
  const s = (k: string) => String(form.get(k) ?? '').trim();
  const lineIds = form.getAll('line').map(Number);
  await act('/vendor/deliveries', async () => {
    // ponytail: scanned DC PDF upload skipped (decided with Saad); it would go here, see Task 16's invoice upload.
    await recordDispatch(me, Number(form.get('po')), {
      dcNumber: s('dc_number'), deliveredOn: s('delivered_on'),
      lines: lineIds.map((id) => ({ poLineId: id, qty: s(`qty_${id}`) === '' ? 0 : Number(s(`qty_${id}`)) })),
    });
  });
}

export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('vendor');
  const error = errorMessage((await searchParams).error);
  const pos = await openPos(me);

  return (
    <main className="page">
      <h1 className="h1">Deliveries</h1>
      {error && <p className="error">{error}</p>}
      {pos.map((po) => (
        <form key={po.poId} action={dispatch} className="card flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="h2">{po.poNumber}</h2>
            <a href={`/documents/po/${encodeURIComponent(po.poNumber)}`} target="_blank" className="link text-sm">View / download PO</a>
          </div>
          <input type="hidden" name="po" value={po.poId} />
          <table className="tbl">
            <thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">Delivered so far</th><th>This delivery</th></tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.poLineId}>
                  <td className="font-mono">{l.itemCode}</td><td className="num">{l.ordered}</td><td className="num">{l.delivered}</td>
                  <td>
                    <input type="hidden" name="line" value={l.poLineId} />
                    <input name={`qty_${l.poLineId}`} type="number" min="0" step="0.01" className="input w-28" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {po.dcs.length > 0 && (
            <p className="muted">Challans filed: {po.dcs.map((d, k) => (
              <span key={d.dcId}>{k > 0 && ', '}<a href={`/documents/dc/${encodeURIComponent(d.dcNumber)}`} target="_blank" className="link">{d.dcNumber}</a></span>
            ))}</p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <label className="field">Delivery challan no.<input name="dc_number" required className="input" placeholder="DC-KPP-4410" /></label>
            <label className="field">Delivered on<input name="delivered_on" type="date" required className="input" /></label>
            <button className="btn">Record delivery challan</button>
          </div>
        </form>
      ))}
      {!pos.length && <p className="card muted">No open purchase orders.</p>}
    </main>
  );
}
