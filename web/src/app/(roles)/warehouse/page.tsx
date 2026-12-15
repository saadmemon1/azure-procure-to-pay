import { requireRole } from '@/lib/auth';
import { openPos, recordGrn } from '@/lib/repo/fulfilment';
import { errorMessage } from '@/lib/repo/sourcing';
import { act } from '../act';

async function receive(form: FormData) {
  'use server';
  const me = await requireRole('warehouse');
  const n = (k: string) => (String(form.get(k) ?? '').trim() === '' ? 0 : Number(form.get(k)));
  const lineIds = form.getAll('line').map(Number);
  await act('/warehouse', async () => {
    await recordGrn(me, Number(form.get('po')), {
      dcId: form.get('dc') ? Number(form.get('dc')) : null,
      lines: lineIds.map((id) => ({ poLineId: id, received: n(`received_${id}`), accepted: n(`accepted_${id}`), rejected: n(`rejected_${id}`) })),
    });
  });
}

export default async function WarehousePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('warehouse');
  const error = errorMessage((await searchParams).error);
  const pos = await openPos(me);
  const qty = (name: string) => <input name={name} type="number" min="0" step="0.01" className="input w-24" />;

  return (
    <main className="page">
      <h1 className="h1">Goods receiving</h1>
      {error && <p className="error">{error}</p>}
      {pos.map((po) => (
        <form key={po.poId} action={receive} className="card flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="h2">{po.poNumber} <span className="font-normal text-muted">{po.vendorName}</span> <span className={`chip chip-${po.status}`}>{po.status.replace('_', ' ')}</span></h2>
            <a href={`/documents/po/${encodeURIComponent(po.poNumber)}`} target="_blank" className="link text-sm">View / download PO</a>
          </div>
          <input type="hidden" name="po" value={po.poId} />
          <table className="tbl">
            <thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Accepted</th><th className="num">Open</th><th>Received now</th><th>Accepted</th><th>Rejected</th></tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.poLineId}>
                  <td className="font-mono">{l.itemCode}</td><td className="num">{l.ordered}</td><td className="num">{l.received}</td><td className="num">{l.accepted}</td><td className="num font-semibold">{l.open}</td>
                  <td><input type="hidden" name="line" value={l.poLineId} />{qty(`received_${l.poLineId}`)}</td>
                  <td>{qty(`accepted_${l.poLineId}`)}</td><td>{qty(`rejected_${l.poLineId}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-end gap-3">
            <label className="field">Against delivery challan
              <select name="dc" className="input">
                <option value="">(none)</option>
                {po.dcs.map((d) => <option key={d.dcId} value={d.dcId}>{d.dcNumber}, {d.deliveredOn.toISOString().slice(0, 10)}</option>)}
              </select>
            </label>
            <button className="btn">Record GRN</button>
          </div>
          {po.dcs.length > 0 && (
            <p className="muted">Challans: {po.dcs.map((d, k) => (
              <span key={d.dcId}>{k > 0 && ', '}<a href={`/documents/dc/${encodeURIComponent(d.dcNumber)}`} target="_blank" className="link">{d.dcNumber}</a></span>
            ))}</p>
          )}
        </form>
      ))}
      {!pos.length && <p className="card muted">No purchase orders waiting for goods.</p>}
    </main>
  );
}
