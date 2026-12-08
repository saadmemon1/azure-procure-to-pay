// Test-only: dev login via DefaultAzureCredential, no impersonation. Never import from src/.
import sql from 'mssql';
import { DefaultAzureCredential } from '@azure/identity';

export async function devExec(query: string, params: Record<string, unknown> = {}) {
  const tok = await new DefaultAzureCredential().getToken('https://database.windows.net/.default');
  const pool = await new sql.ConnectionPool({
    server: process.env.SQL_SERVER!,
    database: process.env.SQL_DATABASE ?? 'p2p',
    options: { encrypt: true },
    authentication: { type: 'azure-active-directory-access-token', options: { token: tok.token } },
  }).connect();
  try {
    const req = pool.request();
    for (const [k, v] of Object.entries(params)) req.input(k, v ?? null);
    return await req.query(query);
  } finally {
    await pool.close();
  }
}
