import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { withService, type DbContext, type Role } from '@/lib/db';

// ponytail: switcher mode only. Entra app registration was not available,
// so Easy Auth can't exist; add x-ms-client-principal parsing here if a tenant ever allows it.
export const USER_COOKIE = 'nbp2p_dev_user';

export type AppUser = DbContext & { entraOid: string; displayName: string };

type Row = {
  user_id: number; entra_oid: string; display_name: string; role: Role;
  department_id: number | null; vendor_id: number | null;
};

// cache(): the header and the page both ask, the database is asked once per request.
export const getCurrentUser = cache(async (): Promise<AppUser | null> => {
  const raw = (await cookies()).get(USER_COOKIE)?.value;
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  const r = await withService<Row>(
    'SELECT user_id, entra_oid, display_name, role, department_id, vendor_id FROM app.app_users WHERE user_id = @id',
    { id: Number(raw) },
  );
  const u = r.recordset[0];
  if (!u) return null;
  return {
    role: u.role, userId: u.user_id, departmentId: u.department_id, vendorId: u.vendor_id,
    entraOid: u.entra_oid, displayName: u.display_name,
  };
});

export async function requireRole(...roles: Role[]): Promise<AppUser> {
  const u = await getCurrentUser();
  if (!u) redirect('/switch-user');
  if (!roles.includes(u.role)) redirect('/');
  return u;
}
