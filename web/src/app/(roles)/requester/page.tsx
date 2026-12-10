import { requireRole } from '@/lib/auth';
import { createPr, errorMessage, listItems, listPrs } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../act';

// ponytail: three fixed line slots, blank ones ignored; add dynamic rows if a PR ever needs more.
const SLOTS = [0, 1, 2];

async function create(form: FormData) {
  'use server';
  const me = await requireRole('requester');
  const s = (k: string) => String(form.get(k) ?? '').trim();
  await act('/requester', async () => {
    await createPr(me, {
      requiredBy: s('required_by'), costCentre: s('cost_centre'), budgetLine: s('budget_line'),
      priority: s('priority'), justification: s('justification'),
      lines: SLOTS.filter((i) => s(`item_${i}`)).map((i) => ({ itemCode: s(`item_${i}`), quantity: Number(s(`qty_${i}`)) })),
    });
  });
}

export default async function RequesterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('requester');
  const error = errorMessage((await searchParams).error);
  const [items, prs] = await Promise.all([listItems(me), listPrs(me)]);

  return (
    <main className="page">
      <h1 className="h1">Purchase requisitions</h1>
      {error && <p className="error">{error}</p>}

      <form action={create} className="card flex flex-col gap-3">
        <h2 className="h2">New requisition</h2>
        {SLOTS.map((i) => (
          <div key={i} className="flex gap-2">
            <select name={`item_${i}`} className="input flex-1" defaultValue="">
              <option value="">{i === 0 ? 'Choose an item' : '(optional) another item'}</option>
              {items.map((it) => <option key={it.item_code} value={it.item_code}>{it.item_code} · {it.description}</option>)}
            </select>
            <input name={`qty_${i}`} type="number" min="1" step="1" placeholder="Qty" className="input w-24" />
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="field">Required by<input name="required_by" type="date" required className="input" /></label>
          <label className="field">Cost centre<input name="cost_centre" className="input" placeholder="HR-OPS-104" /></label>
          <label className="field">Budget line<input name="budget_line" className="input" /></label>
          <label className="field">Priority
            <select name="priority" className="input" defaultValue="normal">
              <option value="normal">Normal</option><option value="urgent">Urgent</option>
            </select>
          </label>
        </div>
        <label className="field">Justification<textarea name="justification" rows={2} className="input" /></label>
        <div><button className="btn">Submit requisition</button></div>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="h2">Your department&apos;s requisitions</h2>
        <table className="tbl">
          <thead><tr><th>Number</th><th>Lines</th><th>Required by</th><th>Raised by</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {prs.map((p) => (
              <tr key={p.pr_id}>
                <td className="font-mono">{p.pr_number}</td><td>{p.lines}</td>
                <td>{p.required_by.toISOString().slice(0, 10)}</td><td>{p.requester}</td>
                <td>{formatPkt(p.created_at)}</td><td><span className={`chip chip-${p.status}`}>{p.status}</span></td>
              </tr>
            ))}
            {!prs.length && <tr><td colSpan={6} className="muted">None yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </main>
  );
}
