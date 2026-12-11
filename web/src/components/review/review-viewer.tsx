'use client';
// Ported from ReconAI's evidence-pdf-viewer (Apache-2.0, Saad's own): pdfjs page stack + highlight overlays + an
// active key that scrolls to its highlight. ReconAI located citations by text search over DocAI segments; here
// Document Intelligence already gives the polygons, so all of that matching is gone.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ExtractedLine } from '@/lib/intake/types';
import type { Finding } from '@/lib/match';
import { pkr } from '@/lib/money';
import { CELL, findingDoc, showFindingValue, type CellHighlight, type Highlight } from '@/lib/review';
import type { DocKind } from '@/lib/repo/fulfilment';

// Highlighter-pen marks everywhere (PDF boxes, document cells, XLSX cells): light yellow for every finding, bright
// yellow for the one under review. Severity lives in the findings table only, so marks never cover the text.
const TABS: [DocKind, string][] = [['po', 'PO'], ['grn', 'GRN'], ['dc', 'DC']];
const SHEET_PX = 810; // 210mm sheet + a little air; the right pane scales documents down to fit its width

// pdfjs is browser-only: loaded on first use, never during SSR. The worker URL is emitted by Turbopack from node_modules.
const loadPdfJs = () => import('pdfjs-dist').then((m) => {
  m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return m;
});

// DI polygons are in inches from the page's top-left; pdfjs page size at scale 1 is in points (1/72 inch),
// so each page's SVG overlay uses a viewBox in inches and the polygons go in unchanged.
const toPoints = (poly: number[]) => poly.map((v, i) => (i % 2 ? `${v} ` : `${v},`)).join('').trim(); // "x,y x,y ..."

export function ReviewViewer({ fileUrl, findings, highlights, cells, lines, counts, po, grn, dc }: {
  fileUrl: string | null; findings: Finding[]; highlights: Highlight[]; cells: CellHighlight[]; lines: ExtractedLine[] | null;
  counts: Record<DocKind, number>; po: ReactNode; grn: ReactNode; dc: ReactNode;
}) {
  const first = highlights[0]?.findingIndex ?? cells[0]?.findingIndex ?? null;
  const [active, setActive] = useState<number | null>(first);
  const [tab, setTab] = useState<DocKind>((first != null && findingDoc(findings[first].check)) || 'po');
  const [scale, setScale] = useState(0.75);
  const docPane = useRef<HTMLDivElement>(null);
  const tipBox = useRef<HTMLParagraphElement>(null);
  const [pages, setPages] = useState<{ w: number; h: number }[]>([]); // inches
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const rows = useRef<(HTMLTableRowElement | null)[]>([]);

  useEffect(() => {
    if (!fileUrl) return;
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const r = await fetch(fileUrl);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const doc = await pdfjs.getDocument({ data: await r.arrayBuffer() }).promise;
        const sizes = [];
        for (let p = 1; p <= doc.numPages; p++) {
          const vp = (await doc.getPage(p)).getViewport({ scale: 1 });
          sizes.push({ w: vp.width / 72, h: vp.height / 72 });
        }
        if (cancelled) return;
        docRef.current = doc;
        setPages(sizes);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();
    return () => { cancelled = true; };
  }, [fileUrl]);

  // Draw once the page boxes exist. ponytail: rendered at the pane's width on load; a later resize only scales the bitmap.
  useEffect(() => {
    const doc = docRef.current;
    if (status !== 'ready' || !doc) return;
    let cancelled = false;
    (async () => {
      const dpr = window.devicePixelRatio || 1;
      for (let p = 1; p <= doc.numPages && !cancelled; p++) {
        const canvas = canvases.current[p - 1];
        if (!canvas) continue;
        const page = await doc.getPage(p);
        const viewport = page.getViewport({ scale: (canvas.clientWidth * dpr) / page.getViewport({ scale: 1 }).width });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise.catch(() => {});
      }
    })();
    return () => { cancelled = true; };
  }, [status, pages]);

  // ReconAI's scrollToKey: centre the finding's first highlight in the PDF pane.
  const scrollToFinding = (i: number) => {
    const h = highlights.find((x) => x.findingIndex === i);
    const el = scroller.current, pageEl = h && pageEls.current[h.page - 1], size = h && pages[h.page - 1];
    if (!h || !el || !pageEl || !size) return;
    const ys = h.polygon.filter((_, k) => k % 2);
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: Math.max(0, pageEl.offsetTop + (mid / size.h) * pageEl.offsetHeight - el.clientHeight / 2), behavior: reduced ? 'auto' : 'smooth' });
  };
  // A finding chosen anywhere: mark it active and switch the right pane to the document that disagrees (others keep the tab).
  const choose = (i: number) => { setActive(i); const d = findingDoc(findings[i].check); if (d) setTab(d); };
  const selectRow = (i: number) => { choose(i); scrollToFinding(i); };
  const selectHighlight = (i: number) => { choose(i); rows.current[i]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };

  // Documents are server-rendered (components/docs.tsx), so their cells are marked here through data attributes
  // that globals.css styles: data-mark = light yellow, data-active = bright yellow.
  useEffect(() => {
    for (const el of docPane.current?.querySelectorAll<HTMLElement>('[data-cell]') ?? []) {
      const mine = cells.filter((c) => c.cell === el.dataset.cell);
      if (!mine.length) continue;
      el.dataset.mark = '';
      el.dataset.finding = String(mine[0].findingIndex);
      el.toggleAttribute('data-active', mine.some((c) => c.findingIndex === active));
    }
  }, [cells, active]);

  // Fit the 210mm sheets to the pane's width.
  useEffect(() => {
    const el = docPane.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / SHEET_PX)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll the active finding's cell in the visible tab to the middle of the pane.
  useEffect(() => {
    const pane = docPane.current;
    const c = cells.find((x) => x.findingIndex === active && x.doc === tab);
    const el = c && pane?.querySelector<HTMLElement>(`[data-tab="${tab}"] [data-cell="${CSS.escape(c.cell)}"]`);
    if (!pane || !el) return;
    const top = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pane.scrollTo({ top: Math.max(0, top - pane.clientHeight / 2), behavior: reduced ? 'auto' : 'smooth' });
  }, [cells, active, tab, scale]);

  // Explanation tooltip: only while the mouse is over a marked cell; sits above it (below if there's no room).
  const showTip = (target: EventTarget) => {
    const pane = docPane.current, box = tipBox.current;
    if (!pane || !box) return;
    const el = (target as HTMLElement).closest<HTMLElement>('[data-mark]');
    box.hidden = !el;
    if (!el) return;
    box.textContent = cells.filter((c) => c.cell === el.dataset.cell && c.doc === tab).map((c) => `${c.findingIndex + 1}. ${c.explanation}`).join('\n');
    const p = pane.getBoundingClientRect(), r = el.getBoundingClientRect();
    const above = r.top - p.top + pane.scrollTop - box.offsetHeight - 6;
    box.style.top = `${above >= pane.scrollTop ? above : r.bottom - p.top + pane.scrollTop + 6}px`;
    box.style.left = `${Math.max(8, Math.min(r.left - p.left + pane.scrollLeft, pane.clientWidth - box.offsetWidth - 8))}px`;
  };

  // XLSX: the finding index that flags this line's cell, if any
  const flagged = (l: ExtractedLine, col: string) => findings.findIndex((f) => CELL[f.check] === col && (f.itemCode ?? null) === l.itemCode);
  const xlsxCell = (l: ExtractedLine, col: string, v: ReactNode) => {
    const i = flagged(l, col);
    return i < 0 ? <td>{v}</td> : (
      <td data-mark="" data-active={i === active || undefined} title={`${i + 1}. ${findings[i].message}`} onClick={() => selectHighlight(i)}>{v}</td>
    );
  };
  const docsFor = (d: DocKind) => cells.filter((c) => c.doc === d).map((c) => c.findingIndex);

  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="h2">Findings</h2>
        {findings.length ? (
          <table className="tbl">
            <thead><tr><th>#</th><th>Severity</th><th>Check</th><th>Item</th><th>Expected</th><th>Actual</th><th>Detail</th></tr></thead>
            <tbody>
              {findings.map((f, i) => (
                <tr key={i} ref={(el) => { rows.current[i] = el; }} onClick={() => selectRow(i)}
                  className={`cursor-pointer ${i === active ? 'bg-yellow-100 dark:bg-yellow-900/40' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900'}`}>
                  <td><span className={`nbadge nbadge-${f.severity}`}>{i + 1}</span></td>
                  <td className={`font-medium sev-${f.severity}`}>{f.severity}</td><td className="font-mono">{f.check}</td>
                  <td className="font-mono">{f.itemCode ?? ''}</td><td>{showFindingValue(f.check, f.expected)}</td><td>{showFindingValue(f.check, f.actual)}</td>
                  <td>{f.message}{highlights.some((h) => h.findingIndex === i) && <span className="muted"> (on invoice)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">Clean match: no findings.</p>}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className="h2">Invoice as uploaded</h2>
          {lines ? (
            <table className="tbl">
              <thead><tr><th>Item code</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead>
              <tbody>
                {lines.map((l, k) => (
                  <tr key={k}>
                    {xlsxCell(l, 'itemCode', <span className="font-mono">{l.itemCode ?? '-'}</span>)}<td>{l.description ?? '-'}</td>
                    {xlsxCell(l, 'quantity', l.quantity ?? '-')}{xlsxCell(l, 'unitPrice', pkr(l.unitPrice))}{xlsxCell(l, 'amount', pkr(l.amount))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div ref={scroller} className="relative h-[75vh] overflow-auto rounded border border-zinc-200 bg-zinc-100 p-2 dark:border-zinc-800 dark:bg-zinc-900">
              {!fileUrl && <p className="muted p-4">No file stored for this invoice.</p>}
              {fileUrl && status === 'loading' && <p className="muted p-4">Loading the PDF...</p>}
              {status === 'error' && <p className="muted p-4">Could not render the PDF. Use Download original.</p>}
              {pages.map((size, k) => (
                <div key={k} ref={(el) => { pageEls.current[k] = el; }} className="relative mb-2 bg-white shadow-sm" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
                  <canvas ref={(el) => { canvases.current[k] = el; }} className="absolute inset-0 h-full w-full" />
                  <svg className="absolute inset-0 h-full w-full mix-blend-multiply" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
                    {highlights.filter((h) => h.page === k + 1).map((h, j) => {
                      // multiply blend = highlighter pen: the yellow tints the paper, the black text stays black
                      const on = h.findingIndex === active;
                      return (
                        <polygon key={j} points={toPoints(h.polygon)} onClick={() => selectHighlight(h.findingIndex)}
                          className={`cursor-pointer transition-colors ${on ? 'fill-yellow-300 stroke-yellow-500' : 'fill-yellow-100'}`} strokeWidth={1.5} vectorEffect="non-scaling-stroke">
                          <title>{`${h.findingIndex + 1}. ${h.reason}`}</title>
                        </polygon>
                      );
                    })}
                  </svg>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center gap-1" role="tablist">
            {TABS.map(([d, label]) => (
              <button key={d} type="button" role="tab" aria-selected={tab === d} onClick={() => setTab(d)}
                className={`flex items-center gap-1 rounded-t border-b-2 px-3 py-1.5 text-sm font-medium ${tab === d ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent muted hover:text-zinc-900 dark:hover:text-zinc-100'}`}>
                {label}{counts[d] > 1 && <span className="muted">({counts[d]})</span>}
                {docsFor(d).map((i) => <span key={i} className={`nbadge nbadge-${findings[i].severity}`}>{i + 1}</span>)}
              </button>
            ))}
          </div>
          <div ref={docPane} className="relative h-[75vh] overflow-auto rounded border border-zinc-200 bg-zinc-100 p-2 dark:border-zinc-800 dark:bg-zinc-900"
            onMouseOver={(e) => showTip(e.target)} onMouseLeave={() => { if (tipBox.current) tipBox.current.hidden = true; }}
            onClick={(e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-finding]'); if (t) selectHighlight(Number(t.dataset.finding)); }}>
            {/* ponytail: CSS zoom (all current browsers); stacked GRNs / DCs scroll inside the pane */}
            <div style={{ zoom: scale }}>
              {TABS.map(([d]) => (
                <div key={d} data-tab={d} hidden={tab !== d} className="flex flex-col gap-4">{{ po, grn, dc }[d]}</div>
              ))}
            </div>
            <p ref={tipBox} hidden className="pointer-events-none absolute z-20 max-w-sm rounded bg-zinc-900 px-2 py-1 text-xs whitespace-pre-line text-white shadow-lg" />
          </div>
        </section>
      </div>
    </>
  );
}
