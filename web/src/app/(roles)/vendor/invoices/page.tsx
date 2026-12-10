import { requireRole } from '@/lib/auth';
import { listBankChanges, listInvoices, requestBankChange, submitInvoice } from '@/lib/repo/invoice';
import { bad, errorMessage } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../../act';

const money = (n: number | null) => (n == null ? '-' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

async function upload(form: FormData) {
  'use server';
  const me = await requireRole('vendor');
  await act('/vendor/invoices', async () => {
    const f = form.get('file');
    if (!(f instanceof File)) throw bad('file_type');
    await submitInvoice(me, f);
  });
}

async function bankChange(form: FormData) {
  'use server';
  const me = await requireRole('vendor');
  await act('/vendor/invoices', async () => {
    await requestBankChange(me, String(form.get('iban') ?? ''), String(form.get('bank') ?? ''));
  });
}

export default async function VendorInvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('vendor');
  const error = errorMessage((await searchParams).error);
  const [invoices, requests] = await Promise.all([listInvoices(me), listBankChanges(me)]);

  return (
    <main className="page">
      <h1 className="h1">Invoices</h1>
      {error && <p className="error">{error}</p>}

      <form action={upload} className="card flex flex-wrap items-end gap-3">
        <label className="field">Invoice (PDF, or XLSX in the published template)
          <input name="file" type="file" accept=".pdf,.xlsx" required className="input" />
        </label>
        <button className="btn">Upload and match</button>
      </form>

      <table className="tbl">
        <thead><tr><th>Invoice</th><th>PO</th><th>Source</th><th>Total</th><th>Uploaded</th><th>Status</th></tr></thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.invoice_id}>
              <td className="font-mono">{i.invoice_number ?? '(unread)'}</td><td className="font-mono">{i.po_number ?? '-'}</td>
              <td>{i.source}</td><td>{money(i.total)}</td><td>{formatPkt(i.uploaded_at)}</td><td>{i.status.replace('_', ' ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!invoices.length && <p className="muted">No invoices yet.</p>}

      <section className="card flex flex-col gap-3">
        <h2 className="h2">Bank details</h2>
        <p className="muted">Bank details cannot be edited here. Send a change request; Finance verifies and applies it.</p>
        <form action={bankChange} className="flex flex-wrap items-end gap-3">
          <label className="field">New IBAN<input name="iban" required className="input w-72 font-mono" placeholder="PK36 MEZN 0001 2300 4471 8890" /></label>
          <label className="field">Bank and branch<input name="bank" required className="input w-72" /></label>
          <button className="btn">Request change</button>
        </form>
        {requests.length > 0 && (
          <table className="tbl">
            <thead><tr><th>Requested</th><th>New IBAN</th><th>Bank</th><th>Status</th></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.request_id}>
                  <td>{formatPkt(r.requested_at)}</td><td className="font-mono">{r.new_iban}</td><td>{r.new_bank_name}</td><td>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
