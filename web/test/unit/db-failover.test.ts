import { beforeEach, expect, test, vi } from 'vitest';

// After a failover the old primary is a healthy-looking but read-only copy (error 3906). A pool that reconnected
// to it too early must be dropped, or that app instance fails every write until it restarts (seen 11 Dec, drill 3).
const h = vi.hoisted(() => ({ pools: 0, queries: 0, closed: 0, fail: (() => undefined) as (pool: number) => Error | undefined }));

vi.mock('@azure/identity', () => ({
  DefaultAzureCredential: class {
    getToken = async () => ({ token: 't', expiresOnTimestamp: Date.now() + 3600_000 });
  },
}));
vi.mock('mssql', async (orig) => {
  const real = (await orig<{ default: object }>()).default;
  class ConnectionPool {
    n = ++h.pools;
    connect = async () => this;
    close = async () => void h.closed++;
    request = () => ({
      input: () => undefined,
      query: async () => {
        h.queries++;
        const e = h.fail(this.n);
        if (e) throw e;
        return { recordset: [{ pool: this.n }] };
      },
    });
  }
  return { default: Object.assign(Object.create(real), { ConnectionPool }) };
});

const sqlError = (number: number) => Object.assign(new Error(`sql ${number}`), { number });

beforeEach(() => {
  vi.resetModules();
  Object.assign(h, { pools: 0, queries: 0, closed: 0, fail: () => undefined });
});

test('a read-only database drops the pool and runs the batch once more on a new connection', async () => {
  h.fail = (pool) => (pool === 1 ? sqlError(3906) : undefined);
  const { withRole } = await import('@/lib/db');
  const r = await withRole<{ pool: number }>({ role: 'finance', userId: 4, departmentId: null, vendorId: null }, 'SELECT 1');
  expect(r.recordset[0].pool).toBe(2);
  expect(h.closed).toBe(1);
});

test('still read-only: gives up after one retry, and the next request starts on a fresh pool', async () => {
  h.fail = (pool) => (pool <= 2 ? sqlError(3906) : undefined);
  const { withService } = await import('@/lib/db');
  await expect(withService('INSERT 1')).rejects.toThrow('sql 3906');
  expect(h.queries).toBe(2);
  expect((await withService<{ pool: number }>('INSERT 1')).recordset[0].pool).toBe(3);
});

test('any other error is never retried', async () => {
  h.fail = () => sqlError(2601);
  const { withService } = await import('@/lib/db');
  await expect(withService('INSERT 1')).rejects.toThrow('sql 2601');
  expect([h.queries, h.pools]).toEqual([1, 1]);
});
