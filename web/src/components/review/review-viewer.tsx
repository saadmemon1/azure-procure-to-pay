'use client';
// Ported from ReconAI's evidence-pdf-viewer (Apache-2.0, Saad's own): pdfjs page stack + highlight overlays + an
// active key that scrolls to its highlight. ReconAI located citations by text search over DocAI segments; here
// Document Intelligence already gives the polygons, so all of that matching is gone.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ExtractedLine } from '@/lib/intake/types';
import type { Finding } from '@/lib/match';
import { pkr } from '@/lib/money';
import { CELL, MONEY_CHECKS, type Highlight } from '@/lib/review';

const HOT = 'bg-red-100 font-semibold text-red-800 dark:bg-red-950 dark:text-red-200';

// pdfjs is browser-only: loaded on first use, never during SSR. The worker URL is emitted by Turbopack from node_modules.
const loadPdfJs = () => import('pdfjs-dist').then((m) => {
  m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return m;
});

// DI polygons are in inches from the page's top-left; pdfjs page size at scale 1 is in points (1/72 inch),
// so each page's SVG overlay uses a viewBox in inches and the polygons go in unchanged.
const toPoints = (poly: number[]) => poly.map((v, i) => (i % 2 ? `${v} ` : `${v},`)).join('').trim(); // "x,y x,y ..."

export function ReviewViewer({ fileUrl, findings, highlights, lines, children }: {
  fileUrl: string | null; findings: Finding[]; highlights: Highlight[]; lines: ExtractedLine[] | null; children: ReactNode;
}) {
  const [active, setActive] = useState<number | null>(highlights[0]?.findingIndex ?? null);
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
  const selectRow = (i: number) => { setActive(i); scrollToFinding(i); };
  const selectHighlight = (i: number) => { setActive(i); rows.current[i]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };

  const show = (f: Finding, v: string) => (MONEY_CHECKS.includes(f.check) && v !== '' && !Number.isNaN(Number(v)) ? pkr(Number(v)) : v);
  // XLSX: the finding index that flags this line's cell, if any
  const flagged = (l: ExtractedLine, col: string) => findings.findIndex((f) => CELL[f.check] === col && (f.itemCode ?? null) === l.itemCode);
  const xlsxCell = (l: ExtractedLine, col: string, v: ReactNode) => {
    const i = flagged(l, col);
    return <td className={i < 0 ? '' : `${HOT} cursor-pointer ${i === active ? 'outline-2 outline-red-600' : ''}`} onClick={i < 0 ? undefined : () => selectHighlight(i)}>{v}</td>;
  };

  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="h2">Findings</h2>
        {findings.length ? (
          <table className="tbl">
            <thead><tr><th>Severity</th><th>Check</th><th>Item</th><th>Expected</th><th>Actual</th><th>Detail</th></tr></thead>
            <tbody>
              {findings.map((f, i) => (
                <tr key={i} ref={(el) => { rows.current[i] = el; }} onClick={() => selectRow(i)}
                  className={`cursor-pointer ${i === active ? 'bg-yellow-50 dark:bg-yellow-950' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900'}`}>
                  <td className={`font-medium sev-${f.severity}`}>{f.severity}</td><td className="font-mono">{f.check}</td>
                  <td className="font-mono">{f.itemCode ?? ''}</td><td>{show(f, f.expected)}</td><td>{show(f, f.actual)}</td>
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
                  <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
                    {highlights.filter((h) => h.page === k + 1).map((h, j) => (
                      <polygon key={j} points={toPoints(h.polygon)} strokeWidth={0.02} onClick={() => selectHighlight(h.findingIndex)}
                        className={`cursor-pointer ${h.findingIndex === active
                          ? 'animate-pulse fill-red-400/40 stroke-red-600 motion-reduce:animate-none'
                          : 'fill-yellow-300/40 stroke-yellow-500 hover:fill-yellow-300/70'}`}>
                        <title>{h.reason}</title>
                      </polygon>
                    ))}
                  </svg>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="flex min-w-0 flex-col gap-4">{children}</section>
      </div>
    </>
  );
}
