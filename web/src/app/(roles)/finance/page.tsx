import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listInvoices, submitInvoice, type InvoiceRow } from '@/lib/repo/invoice';
import { bad, errorMessage, listVendors } from '@/lib/repo/sourcing';
import { pkr } from '@/lib/money';
import { formatPkt } from '@/lib/time';
import { SubmitButton } from '@/components/submit-button';
import { act } from '../act';

const QUEUE = ['held', 'blocked', 'human_review'];

// Finance scans and uploads on a vendor's behalf, then lands on the match result.
async function upload(form: FormData) {
  'use server';
  const me = await requireRole('finance');
  await act('/finance', async () => {
    const f = form.get('file');
    if (!(f instanceof File)) throw bad('file_type');
    const r = await submitInvoice(me, f, Number(form.get('vendor')) || undefined);
    return `/finance/invoices/${r.invoiceId}`;
  });
}

function Table({ rows }: { rows: InvoiceRow[] }) {
  if (!rows.length) return <p className="card muted">Nothing here. Uploaded invoices show up as soon as they are checked.</p>;
  return (
    <table className="tbl">
      <thead><tr><th>Invoice</th><th>Vendor</th><th>PO</th><th className="num">Invoiced</th><th className="num">Expected payable</th><th>Uploaded</th><th>Status</th></tr></thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.invoice_id}>
            <td><Link href={`/finance/invoices/${i.invoice_id}`} className="link font-mono">{i.invoice_number ?? `#${i.invoice_id} (unread)`}</Link></td>
            <td>{i.vendor_name}</td><td className="font-mono">{i.po_number ?? '-'}</td><td className="num">{pkr(i.total)}</td>
            <td className="num font-semibold">{pkr(i.expected_payable)}</td><td>{formatPkt(i.uploaded_at)}</td><td><span className={`chip chip-${i.status}`}>{i.status.replace('_', ' ')}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireRole('finance');
  const error = errorMessage((await searchParams).error);
  const [invoices, vendors] = await Promise.all([listInvoices(me), listVendors(me)]);

  return (
    <main className="page">
      <h1 className="h1">Accounts payable</h1>
      {error && <p className="error">{error}</p>}

      <form action={upload} className="card flex flex-wrap items-end gap-3">
        <label className="field">Vendor
          <select name="vendor" required className="input">
            <option value="">Pick a vendor</option>
            {vendors.map((v) => <option key={v.vendor_id} value={v.vendor_id}>{v.name}</option>)}
          </select>
        </label>
        <label className="field">Scanned invoice (PDF or XLSX)
          <input name="file" type="file" accept=".pdf,.xlsx" required className="input" />
        </label>
        <SubmitButton busy="Reading the invoice...">Upload on vendor&apos;s behalf</SubmitButton>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="h2">Needs a decision</h2>
        <Table rows={invoices.filter((i) => QUEUE.includes(i.status))} />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="h2">Recent</h2>
        <Table rows={invoices.filter((i) => !QUEUE.includes(i.status)).slice(0, 20)} />
      </section>
    </main>
  );
}
