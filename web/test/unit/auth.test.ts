import { describe, it, expect, vi, beforeEach } from 'vitest';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));
const withService = vi.fn();
vi.mock('@/lib/db', () => ({ withService: (...a: unknown[]) => withService(...a) }));

import { getCurrentUser, requireRole } from '@/lib/auth';

const sara = { user_id: 1, entra_oid: 'oid-1', display_name: 'Sara Ahmed', role: 'requester', department_id: 3, vendor_id: null };

beforeEach(() => { jar.clear(); withService.mockReset(); });

describe('auth (switcher)', () => {
  it('returns null without a valid cookie, never querying with garbage', async () => {
    expect(await getCurrentUser()).toBeNull();
    jar.set('nbp2p_dev_user', '1; DROP TABLE x');
    expect(await getCurrentUser()).toBeNull();
    expect(withService).not.toHaveBeenCalled();
  });

  it('maps the app_users row to an AppUser', async () => {
    jar.set('nbp2p_dev_user', '1');
    withService.mockResolvedValue({ recordset: [sara] });
    expect(await getCurrentUser()).toEqual({
      role: 'requester', userId: 1, departmentId: 3, vendorId: null, entraOid: 'oid-1', displayName: 'Sara Ahmed',
    });
    expect(withService.mock.calls[0][1]).toEqual({ id: 1 });
  });

  it('requireRole redirects a signed-out user to the switcher and a wrong role home', async () => {
    await expect(requireRole('finance')).rejects.toThrow('REDIRECT /switch-user');
    jar.set('nbp2p_dev_user', '1');
    withService.mockResolvedValue({ recordset: [sara] });
    await expect(requireRole('finance')).rejects.toThrow('REDIRECT /');
    expect((await requireRole('requester', 'finance')).userId).toBe(1);
  });
});
