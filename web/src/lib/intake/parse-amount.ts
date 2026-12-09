export function parseAmount(text: string | number | null): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const m = (text ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}
