import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { decideInvoice, getInvoice, type Decision } from '@/lib/repo/invoice';
import { errorMessage } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../../../act';

const money = (n: number | null) => (n == null ? '-' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (n: number | null) => (n == null ? '-' : `${Math.round(n * 100)}%`);
const SEVERITY: Record<string, string> = {
  critical: 'text-red-700 dark:text-red-300', major: 'text-amber-700 dark:text-amber-300', review: 'text-blue-700 dark:text-blue-300', minor: 'text-zinc-500',
};
const DECIDED = ['approved', 'auto_approved', 'rejected'];

async function decide(form: FormData) {
  'use server';
  const me = await requireRole('finance');
  const id = Number(form.get('id'));
  await act(`/finance/invoices/${id}`, () =>
    decideInvoice(me, id, String(form.get('decision')) as Decision, String(form.get('reason') ?? '')));
}

export default async function InvoicePage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireRole('finance');
  const id = Number((await params).id);
  const error = errorMessage((await searchParams).error);
  const inv = Number.isInteger(id) ? await getInvoice(me, id) : null;
  if (!inv) notFound();
  const { head: h, lines, match: m, findings, approvals } = inv;
  const releaseOnly = h.status === 'held' || h.status === 'blocked'; // approve only by override

  return (
    <main className="page">
      <div>
        <Link href="/finance" className="link text-sm">Back to the queue</Link>
        <h1 className="h1 font-mono">{h.invoice_number ?? `Invoice #${h.invoice_id} (number unread)`}</h1>
        <p className="muted">{h.vendor_name} · {h.source.toUpperCase()} uploaded {formatPkt(h.uploaded_at)} by {h.uploaded_by_name} · status <strong>{h.status.replace('_', ' ')}</strong></p>
        <p className="flex gap-4 text-sm">
          <Link href={`/finance/invoices/${h.invoice_id}/review`} className="link">Match review (side by side)</Link>
          {h.blob_uri && <a href={`/api/invoices/${h.invoice_id}/file`} download className="link">Download original</a>}
        </p>
      </div>
      {error && <p className="error">{error}</p>}

      {m && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Invoiced', money(m.invoiced)], ['Expected payable', money(m.expected_payable)], ['Overbilled', money(m.overbilled)], ['Outcome', m.outcome.replace('_', ' ')]].map(([k, v]) => (
            <div key={k} className="card"><p className="muted">{k}</p><p className="text-xl font-semibold">{v}</p></div>
          ))}
        </section>
      )}

      <section className="card flex flex-col gap-3">
        <h2 className="h2">Read from the invoice</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          <dt className="muted">PO number</dt><dd className="font-mono">{h.po_number ?? '(none or unknown)'}</dd>
          <dt className="muted">Invoice date</dt><dd>{h.invoice_date ? h.invoice_date.toISOString().slice(0, 10) : '-'}</dd>
          <dt className="muted">Subtotal</dt><dd>{money(h.subtotal)}</dd>
          <dt className="muted">Sales tax</dt><dd>{money(h.tax_amount)}</dd>
          <dt className="muted">Total</dt><dd>{money(h.total)}</dd>
          <dt className="muted">IBAN on invoice</dt><dd className="font-mono">{h.iban ?? '-'}</dd>
          <dt className="muted">Lowest OCR confidence</dt><dd>{h.source === 'pdf' ? pct(h.min_confidence) : 'n/a (XLSX)'}</dd>
        </dl>
        <table className="tbl">
          <thead><tr><th>Item code</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Confidence</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="font-mono">{l.item_code ?? '-'}</td><td>{l.description ?? '-'}</td><td>{l.quantity ?? '-'}</td>
                <td>{money(l.unit_price)}</td><td>{pct(l.confidence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="h2">Findings</h2>
        {findings.length ? (
          <table className="tbl">
            <thead><tr><th>Severity</th><th>Check</th><th>Item</th><th>Expected</th><th>Actual</th><th>Detail</th></tr></thead>
            <tbody>
              {findings.map((f, i) => (
                <tr key={i}>
                  <td className={`font-medium ${SEVERITY[f.severity] ?? ''}`}>{f.severity}</td><td className="font-mono">{f.check_type}</td>
                  <td className="font-mono">{f.item_code ?? ''}</td><td>{f.expected}</td><td>{f.actual}</td><td>{f.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">Clean match: no findings.</p>}
      </section>

      {approvals.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="h2">Decisions</h2>
          <ul className="text-sm">
            {approvals.map((a, i) => (
              <li key={i}>{formatPkt(a.decided_at)}: <strong>{a.decision}</strong> by {a.display_name}{a.reason ? `: "${a.reason}"` : ''}</li>
            ))}
          </ul>
        </section>
      )}

      {!DECIDED.includes(h.status) && (
        <form action={decide} className="card flex flex-col gap-3">
          <input type="hidden" name="id" value={h.invoice_id} />
          <label className="field">Reason (required for an override, at least 10 characters)
            <textarea name="reason" rows={2} className="input" />
          </label>
          <div className="flex flex-wrap gap-2">
            {!releaseOnly && <button name="decision" value="approve" className="btn">Approve</button>}
            <button name="decision" value="override" className="btn">Override and approve</button>
            {h.status !== 'held' && <button name="decision" value="hold" className="btn-ghost">Hold</button>}
            <button name="decision" value="reject" className="btn-ghost">Reject</button>
          </div>
        </form>
      )}
    </main>
  );
}
