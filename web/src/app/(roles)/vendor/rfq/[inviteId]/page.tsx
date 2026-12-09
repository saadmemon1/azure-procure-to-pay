import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { errorMessage, submitQuotation, vendorInbox } from '@/lib/repo/sourcing';
import { formatPkt } from '@/lib/time';
import { act } from '../../../act';

async function submit(form: FormData) {
  'use server';
  const me = await requireRole('vendor');
  const inviteId = Number(form.get('invite'));
  const s = (k: string) => String(form.get(k) ?? '').trim();
  const num = (k: string) => (s(k) === '' ? NaN : Number(s(k)));
  await act(`/vendor/rfq/${inviteId}`, async () => {
    // quantities come from the RFQ, never from the form; only prices are the vendor's
    const invite = (await vendorInbox(me)).find((i) => i.inviteId === inviteId);
    if (!invite) return '/vendor'; // not this vendor's invitation
    // ponytail: optional quotation PDF attachment (Blob attachments/) skipped; decision pending with Saad.
    await submitQuotation(me, inviteId, {
      quotationRef: s('quotation_ref'), freight: num('freight'), leadTimeDays: num('lead'), fulfilmentDays: num('fulfil'),
      validUntil: s('valid_until'), paymentTerms: s('terms'), perks: s('perks'),
      lines: invite.lines.map((l) => ({ itemCode: l.itemCode, quantity: l.quantity, unitPrice: num(`price_${l.itemCode}`) })),
    });
    return '/vendor';
  });
}

export default async function QuotationPage({ params, searchParams }: {
  params: Promise<{ inviteId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireRole('vendor');
  const inviteId = Number((await params).inviteId);
  const error = errorMessage((await searchParams).error);
  const invite = (await vendorInbox(me)).find((i) => i.inviteId === inviteId);
  if (!invite) notFound();

  return (
    <main className="page">
      <div>
        <h1 className="h1">Quotation for <span className="font-mono">{invite.rfqNumber}</span></h1>
        <p className="muted">
          Closes {formatPkt(invite.closesAt)}. Sealed: no one can read it before then.
          {invite.submitted && ` Submitting again creates revision ${invite.submitted.revision + 1}; the latest one counts.`}
        </p>
      </div>
      {error && <p className="error">{error}</p>}
      <form action={submit} className="card flex flex-col gap-4">
        <input type="hidden" name="invite" value={invite.inviteId} />
        <table className="tbl">
          <thead><tr><th>Item</th><th>Description</th><th>Qty</th><th>Unit price (PKR, excl. tax)</th></tr></thead>
          <tbody>
            {invite.lines.map((l) => (
              <tr key={l.itemCode}>
                <td className="font-mono">{l.itemCode}</td><td>{l.description}</td><td>{l.quantity}</td>
                <td><input name={`price_${l.itemCode}`} type="number" min="0" step="0.01" required className="input w-32" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <label className="field">Your quotation ref<input name="quotation_ref" required className="input" placeholder="QUOT-A-9912" /></label>
          <label className="field">Freight / delivery (PKR)<input name="freight" type="number" min="0" step="0.01" required defaultValue="0" className="input" /></label>
          <label className="field">Valid until<input name="valid_until" type="date" required className="input" /></label>
          <label className="field">Lead time (days, PO to dispatch-ready)<input name="lead" type="number" min="0" step="1" required className="input" /></label>
          <label className="field">Fulfilment (days to complete delivery)<input name="fulfil" type="number" min="0" step="1" required className="input" /></label>
          <label className="field">Payment terms<input name="terms" required defaultValue="30 days from invoice date" className="input" /></label>
        </div>
        <label className="field">Perks<textarea name="perks" rows={2} className="input" placeholder="e.g. free door delivery" /></label>
        <div><button className="btn">Submit sealed quotation</button></div>
      </form>
    </main>
  );
}
