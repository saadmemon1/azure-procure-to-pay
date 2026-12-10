import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { pkr } from '@/lib/money';
import { getInvoice, getReviewDocs } from '@/lib/repo/invoice';
import { getDocuments } from '@/lib/repo/fulfilment';
import { bySeverity, cellHighlights, highlightsFor, summarySentence, toFinding } from '@/lib/review';
import { ReviewViewer } from '@/components/review/review-viewer';
import { DcDocument, GrnDocument, PoDocument } from '@/components/docs';

const printable = (kind: string, number: string) => (
  <a href={`/documents/${kind}/${encodeURIComponent(number)}`} target="_blank" className="link text-sm">Open printable {number}</a>
);

// Side-by-side match review (spec 5.15a): KPIs + summary + numbered findings on top, invoice with OCR highlights on the
// left, our own PO / GRN / DC rendered from database rows on the right (tabs) with the disagreeing cells marked.
// All text from code.
export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireRole('finance');
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [inv, docs] = await Promise.all([getInvoice(me, id), getReviewDocs(me, id)]);
  if (!inv || !docs) notFound();
  const pd = docs.poId ? await getDocuments(me, { poId: docs.poId }) : null;
  const { head: h, match: m } = inv;
  const findings = bySeverity(inv.findings.map(toFinding));
  const cells = cellHighlights(findings, { tolerancePct: docs.tolerancePct, grnNumbers: pd?.grns.map((g) => g.grnNumber) });
  const file = `/api/invoices/${id}/file`;
  const none = (text: string) => <p className="card muted">{text}</p>;

  return (
    <main className="page max-w-7xl">
      <div>
        <Link href={`/finance/invoices/${id}`} className="link text-sm">Back to the invoice</Link>
        <h1 className="h1">Match review: <span className="font-mono">{h.invoice_number ?? `#${h.invoice_id}`}</span></h1>
        <p className="muted">{h.vendor_name} · PO <span className="font-mono">{h.po_number ?? '(none or unknown)'}</span> · status <span className={`chip chip-${h.status}`}>{h.status.replace('_', ' ')}</span> · {h.blob_uri && <a href={file} download className="link">Download original</a>}</p>
      </div>

      {m && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="card"><p className="muted">Invoiced</p><p className="amt-billed text-xl font-semibold">{pkr(m.invoiced)}</p></div>
          <div className="card"><p className="muted">Expected payable</p><p className="amt-payable text-xl font-semibold">{pkr(m.expected_payable)}</p></div>
          <div className="card"><p className="muted">Overbilled</p><p className={`text-xl font-semibold ${m.overbilled > 0 ? 'amt-over' : 'amt-payable'}`}>{pkr(m.overbilled)}</p></div>
          <div className="card"><p className="muted">Outcome</p><p className="text-xl font-semibold"><span className={`chip chip-${m.outcome} text-base`}>{m.outcome.replace('_', ' ')}</span></p></div>
        </section>
      )}
      <p className="card text-base">{summarySentence(findings)}</p>

      <ReviewViewer fileUrl={h.source === 'pdf' && h.blob_uri ? file : null} findings={findings} cells={cells}
        highlights={docs.extracted ? highlightsFor(findings, docs.extracted) : []} lines={h.source === 'xlsx' ? docs.extracted?.lines ?? [] : null}
        counts={{ po: pd ? 1 : 0, grn: pd?.grns.length ?? 0, dc: pd?.dcs.length ?? 0 }}
        po={pd ? <>{printable('po', pd.po.poNumber)}<PoDocument po={pd.po} /></> : none('No PO matched, so there is nothing to compare against.')}
        grn={pd?.grns.length ? pd.grns.map((g) => <div key={g.grnNumber} className="flex flex-col gap-1">{printable('grn', g.grnNumber)}<GrnDocument grn={g} /></div>)
          : none('No goods received against this PO yet.')}
        dc={pd?.dcs.length ? pd.dcs.map((d, k) => <div key={k} className="flex flex-col gap-1">{printable('dc', d.dcNumber)}<DcDocument dc={d} /></div>)
          : none('No delivery challan filed for this PO.')} />
    </main>
  );
}
