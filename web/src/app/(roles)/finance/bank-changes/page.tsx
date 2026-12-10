import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { applyBankChange, listBankChanges } from '@/lib/repo/invoice';
import { errorMessage } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../../act';

async function apply(form: FormData) {
  'use server';
  const me = await requireRole('finance');
  await act('/finance/bank-changes', () => applyBankChange(me, Number(form.get('request'))));
}

// IBANs render as SQL returns them: full for Finance (UNMASK), masked for everyone else.
export default async function BankChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('finance');
  const error = errorMessage((await searchParams).error);
  const rows = await listBankChanges(me);

  return (
    <main className="page">
      <div>
        <Link href="/finance" className="link text-sm">Back to accounts payable</Link>
        <h1 className="h1">Bank change requests</h1>
        <p className="muted">Applying a request adds a new bank record (history is never overwritten). Invoices for that vendor are then blocked for the bank-change window in settings.</p>
      </div>
      {error && <p className="error">{error}</p>}
      <table className="tbl">
        <thead><tr><th>Vendor</th><th>Requested</th><th>Current IBAN</th><th>New IBAN</th><th>New bank</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.request_id}>
              <td>{r.vendor_name}</td><td>{formatPkt(r.requested_at)}</td>
              <td className="font-mono">{r.status === 'pending' ? r.current_iban ?? '-' : ''}</td>
              <td className="font-mono">{r.new_iban}</td><td>{r.new_bank_name}</td>
              <td>{r.status === 'applied' ? <><span className="chip chip-applied">applied</span> {formatPkt(r.applied_at!)} by {r.applied_by_name}</> : <span className={`chip chip-${r.status}`}>{r.status}</span>}</td>
              <td>
                {r.status === 'pending' && (
                  <form action={apply}>
                    <input type="hidden" name="request" value={r.request_id} />
                    <button className="btn">Apply</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted">No requests.</p>}
    </main>
  );
}
