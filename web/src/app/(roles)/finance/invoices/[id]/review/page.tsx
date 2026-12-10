import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { pkr } from '@/lib/money';
import { getInvoice, getReviewDocs } from '@/lib/repo/invoice';
import { bySeverity, cellHighlights, highlightsFor, summarySentence, toFinding, type CellHighlight } from '@/lib/review';
import { ReviewViewer } from '@/components/review/review-viewer';

const HOT = 'bg-red-100 font-semibold text-red-800 dark:bg-red-950 dark:text-red-200';
const date = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '-');

// Side-by-side match review (spec 5.15a): KPIs + summary + findings on top, invoice with OCR highlights on the left,
// PO and GRNs rendered from database rows on the right with the conflicting cells marked. All text from code.
export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireRole('finance');
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [inv, docs] = await Promise.all([getInvoice(me, id), getReviewDocs(me, id)]);
  if (!inv || !docs) notFound();
  const { head: h, match: m } = inv;
  const findings = bySeverity(inv.findings.map(toFinding));
  const cells = cellHighlights(findings);
  const hot = (doc: CellHighlight['doc'], itemCode: string, column: CellHighlight['column']) =>
    cells.some((c) => c.doc === doc && c.itemCode === itemCode && c.column === column) ? HOT : '';
  const grns = [...new Set(docs.grnLines.map((g) => g.grn_id))].map((gid) => docs.grnLines.filter((g) => g.grn_id === gid));
  const accepted = (code: string) => docs.grnLines.filter((g) => g.item_code === code).reduce((t, g) => t + g.qty_accepted, 0);
  const file = `/api/invoices/${id}/file`;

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

      <ReviewViewer fileUrl={h.source === 'pdf' && h.blob_uri ? file : null} findings={findings}
        highlights={docs.extracted ? highlightsFor(findings, docs.extracted) : []} lines={h.source === 'xlsx' ? docs.extracted?.lines ?? [] : null}>
        {docs.po ? (
          <div className="card flex flex-col gap-2">
            <h2 className="h2">PURCHASE ORDER <span className="font-mono">{docs.po.po_number}</span></h2>
            <p className="muted">{docs.po.vendor_name} · deliver by {date(docs.po.delivery_deadline)} · {docs.po.payment_terms}</p>
            <table className="tbl">
              <thead><tr><th>Item code</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead>
              <tbody>
                {docs.poLines.map((l) => (
                  <tr key={l.item_code}>
                    <td className="font-mono">{l.item_code}</td><td>{l.description}</td>
                    <td className={hot('po', l.item_code, 'quantity')}>{l.quantity}</td>
                    <td className={hot('po', l.item_code, 'unit_price')}>{pkr(l.unit_price)}</td><td>{pkr(l.quantity * l.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-right text-sm">Sub-total (excl. sales tax) <strong>{pkr(docs.poLines.reduce((t, l) => t + l.quantity * l.unit_price, 0))}</strong></p>
          </div>
        ) : <p className="card muted">No PO matched, so there is nothing to compare against.</p>}

        {grns.map((g) => (
          <div key={g[0].grn_id} className="card flex flex-col gap-2">
            <h2 className="h2">GOODS RECEIPT NOTE <span className="font-mono">{g[0].grn_number}</span></h2>
            <p className="muted">Received {date(g[0].received_on)}</p>
            <table className="tbl">
              <thead><tr><th>Item code</th><th>Description</th><th>Ordered</th><th>Received</th><th>Accepted</th><th>Rejected</th></tr></thead>
              <tbody>
                {g.map((l) => (
                  <tr key={l.item_code}>
                    <td className="font-mono">{l.item_code}</td><td>{l.description}</td><td>{l.ordered}</td><td>{l.qty_received}</td>
                    <td className={hot('grn', l.item_code, 'accepted')}>{l.qty_accepted}</td><td>{l.qty_rejected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {docs.po && !grns.length && <p className="card muted">No goods received against this PO yet.</p>}
        {grns.length > 1 && (
          <p className="muted">Accepted across all GRNs: {docs.poLines.map((l) => `${l.item_code} ${accepted(l.item_code)}`).join(', ')}</p>
        )}
      </ReviewViewer>
    </main>
  );
}
