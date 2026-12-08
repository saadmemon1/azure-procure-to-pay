import { describe, it, expect } from 'vitest';
import { withRole, withService, type DbContext } from '@/lib/db';

process.env.SQL_POOL_MAX = '1'; // read lazily when the pool is first created

const ctx = (role: DbContext['role'], o: Partial<DbContext> = {}): DbContext => ({
  role, userId: 1, departmentId: null, vendorId: null, ...o,
});

describe.skipIf(!process.env.INTEGRATION)('withRole (integration)', () => {
  it('runs as the role user', async () => {
    const r = await withRole<{ u: string }>(ctx('vendor', { vendorId: 1 }), 'SELECT USER_NAME() AS u');
    expect(r.recordset[0].u).toBe('vendor_role');
  });

  it('does not leak role after a failed batch', async () => {
    await expect(withRole(ctx('finance'), 'SELECT 1/0')).rejects.toThrow();
    const s = await withService<{ u: string }>('SELECT USER_NAME() AS u');
    expect(s.recordset[0].u).not.toMatch(/_role$/);
    const r = await withRole<{ v: number | null }>(
      ctx('requester'),
      "SELECT CAST(SESSION_CONTEXT(N'vendor_id') AS int) v",
    );
    expect(r.recordset[0].v).toBeNull();
  });

  it('does not leak role after an error in a doomed transaction', async () => {
    await expect(
      withRole(ctx('finance'), 'SET XACT_ABORT ON; BEGIN TRAN; SELECT 1/0;'),
    ).rejects.toThrow();
    const s = await withService<{ u: string; tc: number }>('SELECT USER_NAME() AS u, @@TRANCOUNT AS tc');
    expect(s.recordset[0].u).not.toMatch(/_role$/);
    expect(s.recordset[0].tc).toBe(0);
  });

  it('does not leak role after a misspelled table', async () => {
    await expect(withRole(ctx('finance'), 'SELECT * FROM app.no_such_table')).rejects.toThrow();
    const s = await withService<{ u: string }>('SELECT USER_NAME() AS u');
    expect(s.recordset[0].u).not.toMatch(/_role$/);
  });
});
