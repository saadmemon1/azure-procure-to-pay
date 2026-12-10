import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { getDocuments, type DocKind } from '@/lib/repo/fulfilment';
import { DcDocument, GrnDocument, PoDocument } from '@/components/docs';
import { PrintButton } from '@/components/print-button';

// Printable PO / GRN / DC, rendered on demand from the database rows (never stored as a file). RLS decides who sees
// what: a vendor finds only its own POs and their DCs / GRNs, staff find all; anything not visible is a 404.
export default async function DocumentPage({ params }: { params: Promise<{ kind: string; number: string }> }) {
  const me = await getCurrentUser();
  if (!me) redirect('/switch-user');
  const { kind, number } = await params;
  if (kind !== 'po' && kind !== 'grn' && kind !== 'dc') notFound();
  const d = await getDocuments(me, { kind: kind as DocKind, number });
  const grn = d?.grns.find((g) => g.grnNumber === number), dc = d?.dcs.findLast((x) => x.dcNumber === number);
  const sheet = !d ? null : kind === 'po' ? <PoDocument po={d.po} /> : grn ? <GrnDocument grn={grn} /> : dc ? <DcDocument dc={dc} /> : null;
  if (!sheet) notFound();

  return (
    <main className="flex flex-col items-center gap-4 overflow-x-auto p-6 print:block print:p-0">
      <div className="flex w-[210mm] max-w-full items-center justify-between gap-4 print:hidden">
        <p className="muted">Rendered from the database. Use Download PDF, then Save as PDF.</p>
        <PrintButton />
      </div>
      {sheet}
    </main>
  );
}
