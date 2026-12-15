import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { withService } from '@/lib/db';
import { USER_COOKIE, getCurrentUser } from '@/lib/auth';
import { words } from '@/lib/words';

// Demo stand-in for Entra sign-in. Picking a user only chooses the identity;
// what that user can see is still enforced by row-level security in SQL.
async function pick(form: FormData) {
  'use server';
  const id = String(form.get('id') ?? '');
  if (!/^\d{1,9}$/.test(id)) redirect('/switch-user');
  (await cookies()).set(USER_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect('/');
}

const initials = (name: string) => name.split(' ').map((w) => w[0]).join('').slice(0, 2);

export default async function SwitchUser() {
  const me = await getCurrentUser();
  const users = (await withService<{ user_id: number; display_name: string; role: string }>(
    'SELECT user_id, display_name, role FROM app.app_users ORDER BY user_id',
  )).recordset;
  const groups = [
    { title: 'Company staff', people: users.filter((u) => u.role !== 'vendor') },
    { title: 'Vendors', people: users.filter((u) => u.role === 'vendor') },
  ];
  return (
    <main className="page max-w-4xl">
      <div>
        <h1 className="h1">Switch user</h1>
        <p className="mt-1 text-muted">Demo sign-in. This only chooses who you are; the database decides what that person can see.</p>
      </div>
      <form action={pick} className="grid gap-8 md:grid-cols-2">
        {groups.map((g) => (
          <fieldset key={g.title} className="flex flex-col gap-2">
            <legend className="h2 mb-3">{g.title}</legend>
            {g.people.map((u) => (
              <button key={u.user_id} name="id" value={u.user_id}
                className="card flex cursor-pointer items-center gap-3 p-3 text-left transition-colors duration-150 hover:border-accent">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg bg-ground text-sm font-semibold">{initials(u.display_name)}</span>
                <span className="flex flex-col"><span className="font-medium">{u.display_name}</span><span className="muted">{words(u.role)}</span></span>
                {u.user_id === me?.userId && <span className="marker ml-auto text-sm font-medium">Signed in</span>}
              </button>
            ))}
          </fieldset>
        ))}
      </form>
    </main>
  );
}
