import sql, { type ConnectionPool, type IResult } from 'mssql';
import { DefaultAzureCredential } from '@azure/identity';

export type Role = 'requester' | 'procurement' | 'warehouse' | 'finance' | 'vendor';
export type DbContext = {
  role: Role;
  userId: number;
  departmentId: number | null;
  vendorId: number | null;
};

const ROLES: readonly string[] = ['requester', 'procurement', 'warehouse', 'finance', 'vendor'];
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function roleUser(role: Role): string {
  if (!ROLES.includes(role)) throw new Error(`invalid role: ${role}`);
  return `${role}_role`;
}

export function buildRoleBatch(paramNames: string[]): string {
  for (const n of paramNames) if (!NAME.test(n)) throw new Error(`invalid param name: ${n}`);
  const args = ['@__body', '@__decl', ...paramNames.map((n) => `@${n} = @${n}`)].join(', ');
  return (
    'EXECUTE AS USER = @__role_user; ' +
    "EXEC sp_set_session_context 'user_id', @__user_id; " +
    "EXEC sp_set_session_context 'department_id', @__department_id; " +
    "EXEC sp_set_session_context 'vendor_id', @__vendor_id; " +
    `BEGIN TRY EXEC sp_executesql ${args}; END TRY ` +
    // ROLLBACK first: in a doomed transaction (e.g. error 2601 under XACT_ABORT) REVERT itself fails with 3930
    'BEGIN CATCH IF @@TRANCOUNT > 0 ROLLBACK; REVERT; THROW; END CATCH; REVERT;'
  );
}

function typeOf(v: unknown): { decl: string; type: sql.ISqlTypeFactoryWithNoParams | sql.ISqlType } {
  if (typeof v === 'number' && Number.isInteger(v)) {
    return Math.abs(v) > 2147483647
      ? { decl: 'bigint', type: sql.BigInt }
      : { decl: 'int', type: sql.Int };
  }
  if (typeof v === 'number') return { decl: 'decimal(18,4)', type: sql.Decimal(18, 4) };
  if (typeof v === 'boolean') return { decl: 'bit', type: sql.Bit };
  if (v instanceof Date) return { decl: 'datetime2', type: sql.DateTime2 };
  if (Buffer.isBuffer(v)) return { decl: 'varbinary(max)', type: sql.VarBinary(sql.MAX) };
  return { decl: 'nvarchar(max)', type: sql.NVarChar(sql.MAX) }; // string, null, undefined
}

export function sqlDecl(params: Record<string, unknown>): string {
  return Object.entries(params)
    .map(([k, v]) => `@${k} ${typeOf(v).decl}`)
    .join(', ');
}

// ponytail: single module-level pool; recreated when the AAD token is near expiry.
let pool: ConnectionPool | undefined;
let poolExpires = 0;

async function getPool(): Promise<ConnectionPool> {
  if (pool && Date.now() < poolExpires - 5 * 60_000) return pool;
  const tok = await new DefaultAzureCredential().getToken('https://database.windows.net/.default');
  const old = pool;
  pool = await new sql.ConnectionPool({
    server: process.env.SQL_SERVER!,
    database: process.env.SQL_DATABASE ?? 'p2p',
    options: { encrypt: true },
    pool: { max: Number(process.env.SQL_POOL_MAX ?? 10) },
    authentication: {
      type: 'azure-active-directory-access-token',
      options: { token: tok.token },
    },
  }).connect();
  poolExpires = tok.expiresOnTimestamp;
  old?.close().catch(() => {});
  return pool;
}

function addParams(req: sql.Request, params: Record<string, unknown>) {
  for (const [k, v] of Object.entries(params)) req.input(k, typeOf(v).type, v ?? null);
}

export async function withRole<T = unknown>(
  ctx: DbContext,
  body: string,
  params: Record<string, unknown> = {},
): Promise<IResult<T>> {
  const batch = buildRoleBatch(Object.keys(params));
  const req = (await getPool()).request();
  req.input('__role_user', sql.NVarChar(128), roleUser(ctx.role));
  req.input('__user_id', sql.Int, ctx.userId);
  req.input('__department_id', sql.Int, ctx.departmentId);
  req.input('__vendor_id', sql.Int, ctx.vendorId);
  req.input('__body', sql.NVarChar(sql.MAX), body);
  req.input('__decl', sql.NVarChar(sql.MAX), sqlDecl(params));
  addParams(req, params);
  return req.query<T>(batch);
}

// Only for /api/health and tooling: runs as the managed identity, no impersonation.
export async function withService<T = unknown>(
  body: string,
  params: Record<string, unknown> = {},
): Promise<IResult<T>> {
  const req = (await getPool()).request();
  addParams(req, params);
  return req.query<T>(body);
}
