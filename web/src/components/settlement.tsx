import { pkr } from '@/lib/money';

type Match = { invoiced: number; overbilled: number; expected_payable: number; outcome: string };

// What the vendor asked for, what the checks took off, what we owe. The signs appear only when the sum really holds
// (an invoice without a PO, or one below the expected amount, has no such sum).
export function Settlement({ m, children }: { m: Match; children?: React.ReactNode }) {
  const sums = Math.abs(m.invoiced - m.overbilled - m.expected_payable) < 0.01;
  const sign = (s: string) => <span aria-hidden className="hidden self-end pb-1 text-2xl text-muted sm:block">{sums ? s : ''}</span>;
  return (
    <section className="card flex flex-col gap-5">
      {children}
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div><p className="muted">Invoiced</p><p className="text-2xl font-medium tabular-nums">{pkr(m.invoiced)}</p></div>
        {sign('−')}
        <div><p className="muted">Overbilled</p><p className="text-2xl font-medium tabular-nums"><span className={m.overbilled > 0 ? 'marker' : ''}>{pkr(m.overbilled)}</span></p></div>
        {sign('=')}
        <div><p className="muted">Expected payable</p><p className="text-3xl font-semibold tabular-nums">{pkr(m.expected_payable)}</p></div>
        <div className="sm:ml-auto"><p className="muted mb-1">Outcome</p><span className={`chip chip-${m.outcome} px-3 py-1 text-base`}>{m.outcome.replace('_', ' ')}</span></div>
      </div>
    </section>
  );
}
