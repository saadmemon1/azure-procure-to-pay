// Our own documents (PO, GRN, DC) rendered from database rows in the reference template (scenarios/generate.py
// layout1: party block left, title right, two-column field grid, line table, totals, notes, signatures, footer).
// Server-safe, no client JS. Used side by side in the match review and as printable pages (/documents/...).
// Every highlightable cell carries data-cell="<doc>:<itemCode>:<column>" or "<doc>:<field>" for review-viewer.tsx.
import type { ReactNode } from 'react';
import type { DcDoc, DocKind, GrnDoc, PoDoc } from '@/lib/repo/fulfilment';
import { pkr } from '@/lib/money';

const FOOTER = 'SPECIMEN / TEST DATA - NOT A REAL TRANSACTION';
const BUYER = {
  name: 'Northbridge Systems (Pvt) Limited',
  lines: ['Plot 27-C, Khayaban-e-Bukhari, DHA Phase VI, Karachi 75500, Pakistan', 'T +92 21 3584 2200 | procurement@northbridge.com.pk',
    'NTN 4210987-6 | STRN 17-00-8821-004-55'],
};
const DELIVER_TO = 'Northbridge Systems, Plot 27-C, DHA Phase VI, Karachi';
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'long', year: 'numeric' });
const day = (d: Date | null) => (d ? dayFmt.format(d) : '-');

type Col = { key: string; label: string; right?: boolean };
type Row = { itemCode: string } & Record<string, ReactNode>;

function Sheet({ doc, party, title, number, date, fields, cols, rows, totals = [], notes = [], sigs }: {
  doc: DocKind; party: { name: string; lines: string[] }; title: string; number: string; date: string;
  fields: [label: string, value: ReactNode, key?: string][]; cols: Col[]; rows: Row[];
  totals?: [string, string][]; notes?: [string, string][]; sigs: [string, string, string][];
}) {
  return (
    <article className="doc-sheet">
      <header className="flex justify-between gap-6 border-b border-zinc-900 pb-2">
        <div>
          <p className="text-[15px] font-bold">{party.name}</p>
          {party.lines.map((l) => <p key={l}>{l}</p>)}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[14px] font-bold">{title}</p>
          <p className="font-bold">{number}</p>
          <p>Date: {date}</p>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5">
        {fields.map(([label, value, key]) => (
          <div key={label} className="grid grid-cols-[8.5rem_1fr] items-baseline">
            <dt className="text-[9px] font-bold text-zinc-500">{label}</dt>
            <dd data-cell={key && `${doc}:${key}`} className="justify-self-start">{value || '-'}</dd>
          </div>
        ))}
      </dl>

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-zinc-200">
            {cols.map((c) => <th key={c.key} className={`px-1.5 py-1 text-[9px] font-bold ${c.right ? 'text-right' : 'text-left'}`}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={r.itemCode} className="border-b border-zinc-300">
              {cols.map((c) => (
                <td key={c.key} data-cell={c.key === 'n' ? undefined : `${doc}:${r.itemCode}:${c.key}`}
                  className={`px-1.5 py-1 align-top ${c.right ? 'text-right' : ''} ${c.key === 'description' ? '' : 'whitespace-nowrap'}`}>
                  {c.key === 'n' ? n + 1 : r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {totals.length > 0 && (
        <div className="ml-auto flex w-1/2 flex-col gap-0.5">
          {totals.map(([l, v], k) => (
            <p key={l} className={`flex justify-between gap-4 ${k === totals.length - 1 ? 'font-bold' : ''}`}><span>{l}</span><span>{v}</span></p>
          ))}
        </div>
      )}

      {notes.map(([h, t]) => (
        <section key={h}>
          <h3 className="font-bold">{h}</h3>
          <p className="whitespace-pre-line">{t}</p>
        </section>
      ))}

      <div className="mt-auto grid gap-8 pt-10" style={{ gridTemplateColumns: `repeat(${sigs.length}, 1fr)` }}>
        {sigs.map(([a, b, c]) => (
          <div key={a} className="border-t border-zinc-900 pt-1 text-center text-[9.5px]">
            <p>{a}</p><p>{b || ' '}</p><p>{c || ' '}</p>
          </div>
        ))}
      </div>

      <footer className="flex justify-between gap-4 border-t border-zinc-400 pt-1 text-[9px]">
        <span>{party.name}</span><span>{FOOTER}</span><span>{number} | Page 1</span>
      </footer>
    </article>
  );
}

export function PoDocument({ po }: { po: PoDoc }) {
  const sub = po.lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
  return (
    <Sheet doc="po" party={BUYER} title="PURCHASE ORDER" number={po.poNumber} date={day(po.poDate)}
      fields={[
        ['PO NUMBER', po.poNumber, 'po_number'], ['PO DATE', day(po.poDate)], ['VENDOR', po.vendorName, 'vendor'], ['VENDOR CONTACT', po.vendorEmail],
        // PR / quotation refs are hidden by RLS from warehouse and vendors: they show as "-"
        ['RFQ REFERENCE', po.rfqNumber], ['QUOTATION REFERENCE', po.quotationRef], ['PR REFERENCE', po.prNumber],
        ['DELIVERY DEADLINE', day(po.deliveryDeadline)], ['DELIVER TO', DELIVER_TO], ['PAYMENT TERMS', po.paymentTerms],
      ]}
      cols={[{ key: 'n', label: '#' }, { key: 'item_code', label: 'Item Code' }, { key: 'description', label: 'Item Description' },
        { key: 'quantity', label: 'Qty', right: true }, { key: 'uom', label: 'UoM' }, { key: 'unit_price', label: 'Unit Price', right: true },
        { key: 'amount', label: 'Amount', right: true }]}
      rows={po.lines.map((l) => ({ itemCode: l.itemCode, item_code: l.itemCode, description: l.description, quantity: l.quantity, uom: l.uom,
        unit_price: pkr(l.unitPrice), amount: pkr(l.quantity * l.unitPrice) }))}
      totals={[['Sub-total', pkr(sub)], ['Delivery charge', pkr(po.freight)], ['PO Total (exclusive of sales tax)', pkr(sub + po.freight)]]}
      notes={[
        ...(po.rationale ? [['AWARD RATIONALE', po.rationale] as [string, string]] : []),
        ['TERMS AND CONDITIONS', '1. Unit prices on this PO are firm and binding for the full order quantity. No price revision will be accepted at invoicing.\n'
          + '2. Invoices must quote this PO number and must be raised only against quantities actually delivered and accepted by our Receiving department.\n'
          + '3. Partial deliveries require prior written approval. Goods received short will be recorded as such on the Goods Receipt Note.\n'
          + '4. Sales tax at the applicable statutory rate to be shown separately on the invoice.\n'
          + '5. Payment released against a matched set of PO, Goods Receipt Note and invoice.'],
      ]}
      sigs={[['Prepared By', po.preparedBy ?? '', 'Procurement Officer'], ['Approved By', '', 'Manager, Procurement'], ['Authorised By', '', 'Finance Controller']]} />
  );
}

export function GrnDocument({ grn }: { grn: GrnDoc }) {
  const sum = (k: 'received' | 'accepted' | 'rejected') => grn.lines.reduce((t, l) => t + l[k], 0);
  const uom = grn.lines[0]?.uom ?? 'Units';
  const open = grn.poQty - grn.cumulativeReceived;
  return (
    <Sheet doc="grn" party={BUYER} title="GOODS RECEIPT NOTE" number={grn.grnNumber} date={day(grn.receivedOn)}
      fields={[
        ['GRN NUMBER', grn.grnNumber, 'grn_number'], ['RECEIVED DATE', day(grn.receivedOn)], ['PO REFERENCE', grn.poNumber, 'po_number'],
        ['DC REFERENCE', grn.dcNumber, 'dc_number'], ['VENDOR', grn.vendorName], ['RECEIVING LOCATION', 'Main Store, DHA Phase VI, Karachi'],
        ['RECEIVED BY', `${grn.receivedBy} — Warehouse / Receiving`], ['INSPECTION STATUS', 'Completed'],
      ]}
      cols={[{ key: 'n', label: '#' }, { key: 'item_code', label: 'Item Code' }, { key: 'description', label: 'Item Description' },
        { key: 'ordered', label: 'Ordered', right: true }, { key: 'received', label: 'Received', right: true }, { key: 'accepted', label: 'Accepted', right: true },
        { key: 'rejected', label: 'Rejected', right: true }, { key: 'short', label: 'Short', right: true }]}
      rows={grn.lines.map((l) => ({ itemCode: l.itemCode, item_code: l.itemCode, description: l.description, ordered: l.ordered,
        received: l.received, accepted: l.accepted, rejected: l.rejected, short: l.short }))}
      notes={[
        ['RECEIVING REMARKS', `Received ${sum('received')} ${uom}; ${sum('accepted')} accepted and ${sum('rejected')} rejected on inspection. `
          + `Accounts Payable to process payment against accepted units only.`],
        ['PO STATUS AFTER THIS RECEIPT', `PO Quantity: ${grn.poQty} ${uom} | Cumulative Received: ${grn.cumulativeReceived} ${uom} | `
          + `Open Balance: ${open} ${uom} | PO Status: ${open > 0 ? 'Partially Received - OPEN' : 'Received - CLOSED'}`],
      ]}
      sigs={[['Received & Inspected By', grn.receivedBy, 'Warehouse / Receiving'], ['Verified By', '', 'Procurement Officer'], ['Store Records Updated', '', 'Inventory Clerk']]} />
  );
}

export function DcDocument({ dc }: { dc: DcDoc }) {
  // ponytail: vendor address, phone, vehicle and packages are not in the database, so the challan shows what is
  return (
    <Sheet doc="dc" party={{ name: dc.vendorName, lines: [dc.vendorEmail, dc.vendorTax] }} title="DELIVERY CHALLAN" number={dc.dcNumber} date={day(dc.deliveredOn)}
      fields={[
        ['CHALLAN NUMBER', dc.dcNumber, 'dc_number'], ['DELIVERY DATE', day(dc.deliveredOn)], ['PO REFERENCE', dc.poNumber, 'po_number'],
        ['CONSIGNEE', BUYER.name], ['DELIVERY ADDRESS', 'Plot 27-C, DHA Phase VI, Karachi'],
      ]}
      cols={[{ key: 'n', label: '#' }, { key: 'item_code', label: 'Item Code' }, { key: 'description', label: 'Item Description' },
        { key: 'ordered', label: 'Qty Ordered', right: true }, { key: 'qty', label: 'Qty Delivered', right: true },
        { key: 'balance', label: 'Balance', right: true }, { key: 'uom', label: 'UoM' }]}
      rows={dc.lines.map((l) => ({ itemCode: l.itemCode, item_code: l.itemCode, description: l.description, ordered: l.ordered, qty: l.delivered,
        balance: l.balance, uom: l.uom }))}
      notes={[['DECLARATION', 'This challan is issued for the movement of goods only and is not a demand for payment. Goods remain subject to '
        + 'inspection and acceptance by the consignee. Any damage or shortage must be reported within 48 hours of receipt.']]}
      sigs={[['Dispatched By', '', dc.vendorName], ['Received By (Consignee)', 'Name / Signature / Date', '']]} />
  );
}
