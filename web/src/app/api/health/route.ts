import { withService } from '@/lib/db';

// Proves the whole path end to end: App Service -> VNet -> private endpoint -> failover-group listener -> SQL.
// Writes one heartbeat row so the DR drill (Task 23) can measure data loss: the last id before failover vs after.
// withService is allowed here (plan: health + sign-in lookup only); the MI may only INSERT/SELECT ops_heartbeat.
export const dynamic = 'force-dynamic';

export async function GET() {
  const at = new Date().toISOString();
  const region = process.env.REGION_NAME ?? 'local'; // App Service sets REGION_NAME
  try {
    const r = await withService<{ id: number; server: string }>(
      'INSERT app.ops_heartbeat OUTPUT inserted.id DEFAULT VALUES; SELECT @@SERVERNAME AS server;',
    );
    const rs = r.recordsets as unknown as { id: number; server: string }[][];
    return Response.json({ server: rs[1][0].server, region, dbOk: true, heartbeatId: Number(rs[0][0].id), at });
  } catch (e) {
    return Response.json({ server: null, region, dbOk: false, heartbeatId: null, at, error: (e as Error).message }, { status: 503 });
  }
}
