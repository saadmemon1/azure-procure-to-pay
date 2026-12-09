import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { withService } from '@/lib/db';
import { USER_COOKIE, getCurrentUser } from '@/lib/auth';

// Demo stand-in for Entra sign-in. Picking a user only chooses the identity;
// what that user can see is still enforced by row-level security in SQL.
async function pick(form: FormData) {
  'use server';
  const id = String(form.get('id') ?? '');
  if (!/^\d{1,9}$/.test(id)) redirect('/switch-user');
  (await cookies()).set(USER_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect('/');
}

export default async function SwitchUser() {
  const me = await getCurrentUser();
  const users = (await withService<{ user_id: number; display_name: string; role: string }>(
    'SELECT user_id, display_name, role FROM app.app_users ORDER BY user_id',
  )).recordset;
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="mb-1 text-2xl font-semibold">Switch user</h1>
      <p className="mb-6 text-sm text-zinc-500">Demo mode. Signed in as: {me ? `${me.displayName} (${me.role})` : 'nobody'}</p>
      <form action={pick} className="flex flex-col gap-2">
        {users.map((u) => (
          <button key={u.user_id} name="id" value={u.user_id} className="rounded border px-4 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900">
            {u.display_name} <span className="text-zinc-500">· {u.role}</span>
          </button>
        ))}
      </form>
    </main>
  );
}
