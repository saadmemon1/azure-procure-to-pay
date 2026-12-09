import { describe, it, expect } from 'vitest';
import { devExec } from './dev';

describe.skipIf(!process.env.INTEGRATION)('seed (integration)', { timeout: 60_000 }, () => {
  it('loads reference data and leaves the demo sequences unused', async () => {
    const r = await devExec(`
      SELECT (SELECT COUNT(*) FROM app.vendors) AS vendors,
             (SELECT COUNT(*) FROM app.items WHERE item_code = 'NB-MUG-350W') AS mug,
             (SELECT value FROM app.settings WHERE [key] = 'price_tolerance_pct') AS tol,
             CAST(s.current_value AS int) AS po_current, s.last_used_value AS po_last
      FROM sys.sequences s WHERE s.name = 'seq_po'`);
    const row = r.recordset[0];
    expect(row.vendors).toBeGreaterThanOrEqual(4);
    expect(row.mug).toBe(1);
    expect(Number(row.tol)).toBe(2);
    expect(row.po_current).toBe(155);
    expect(row.po_last).toBeNull(); // seeded POs use explicit numbers, never the live sequence
  });
});
