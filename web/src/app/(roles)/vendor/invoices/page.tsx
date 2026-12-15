import { requireRole } from '@/lib/auth';
import { listBankChanges, listInvoices, listMatchFindings, requestBankChange, submitInvoice } from '@/lib/repo/invoice';
import { pkr } from '@/lib/money';
import { vendorReasons } from '@/lib/review';
import { bad, errorMessage } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { SubmitButton } from '@/components/submit-button';
import { act } from '../../act';

const PAID = ['approved', 'auto_approved']; // final and paid: no reasons to act on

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
  const [invoices, requests, findings] = await Promise.all([listInvoices(me), listBankChanges(me), listMatchFindings(me)]);

  return (
    <main className="page">
      <h1 className="h1">Invoices</h1>
      {error && <p className="error">{error}</p>}

      <form action={upload} className="card flex flex-wrap items-end gap-3">
        <label className="field">Invoice (PDF, or XLSX in the published template)
          <input name="file" type="file" accept=".pdf,.xlsx" required className="input" />
        </label>
        <SubmitButton busy="Reading the invoice...">Upload and match</SubmitButton>
      </form>

      <table className="tbl">
        <thead><tr><th>Invoice</th><th>PO</th><th>File</th><th className="num">Total</th><th>Uploaded</th><th>Status</th><th>What to do</th></tr></thead>
        <tbody>
          {invoices.map((i) => {
            const reasons = PAID.includes(i.status) ? [] : vendorReasons(findings.filter((f) => f.invoice_id === i.invoice_id));
            return (
              <tr key={i.invoice_id}>
                <td className="font-mono">{i.invoice_number ?? '(unread)'}</td><td className="font-mono">{i.po_number ?? '-'}</td>
                <td>{i.source.toUpperCase()} <a href={`/api/invoices/${i.invoice_id}/file`} download className="link whitespace-nowrap">Download original</a></td>
                <td className="num">{pkr(i.total)}</td><td>{formatPkt(i.uploaded_at)}</td>
                <td><span className={`chip chip-${i.status}`}>{i.status.replace('_', ' ')}</span></td>
                <td>{reasons.length ? <ul className="list-disc pl-4">{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <span className="muted">-</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!invoices.length && <p className="card muted">No invoices yet. Upload your first one above.</p>}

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
                  <td>{formatPkt(r.requested_at)}</td><td className="font-mono">{r.new_iban}</td><td>{r.new_bank_name}</td><td><span className={`chip chip-${r.status}`}>{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
