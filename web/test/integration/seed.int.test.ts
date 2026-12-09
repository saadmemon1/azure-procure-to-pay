import { describe, it, expect } from 'vitest';
import { devExec } from './dev';

describe.skipIf(!process.env.INTEGRATION)('seed (integration)', { timeout: 60_000 }, () => {
  it('loads reference data and leaves the demo sequences unused', async () => {
    const r = await devExec(`
      SELECT (SELECT COUNT(*) FROM app.vendors) AS vendors,
             (SELECT COUNT(*) FROM app.items WHERE item_code = 'NB-MUG-350W') AS mug,
             (SELECT value FROM app.settings WHERE [key] = 'price_tolerance_pct') AS tol,
             CAST(s.start_value AS int) AS po_start,
             (SELECT COUNT(*) FROM app.purchase_orders WHERE po_number BETWEEN 'PO-2026-0101' AND 'PO-2026-0103') AS seeded_pos
      FROM sys.sequences s WHERE s.name = 'seq_po'`);
    const row = r.recordset[0];
    expect(row.vendors).toBeGreaterThanOrEqual(4);
    expect(row.mug).toBe(1);
    expect(Number(row.tol)).toBe(2);
    // seeded POs carry explicit numbers below the live sequence, so the demo award still gets PO-2026-0155
    // (start_value, not current_value: sourcing.int consumes the sequence, so this holds in any run order)
    expect(row.po_start).toBe(155);
    expect(row.seeded_pos).toBe(3);
  });
});
