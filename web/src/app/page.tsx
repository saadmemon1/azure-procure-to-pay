import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth';
import { SCREENS, TRAIL } from '@/lib/screens';

export default async function Home() {
  const me = await getCurrentUser();
  return (
    <main className="page">
      <div>
        <h1 className="h1">{me ? `Welcome, ${me.displayName}` : 'NB Procure-to-Pay'}</h1>
        <p className="mt-1 text-muted">
          {me ? 'Your part of the purchase is highlighted.' : 'Every purchase, from the first request to the checked invoice.'}
        </p>
      </div>

      <ol className="card grid gap-x-6 gap-y-5 md:grid-cols-5">
        {TRAIL.map((s, i) => {
          const mine = !!me && s.roles.includes(me.role);
          return (
            <li key={s.title} aria-current={mine ? 'step' : undefined} className="flex flex-col gap-1">
              <span className="muted tabular-nums">{i + 1}</span>
              <span className="text-xl font-semibold tracking-tight"><span className={mine ? 'marker -ml-1.5' : ''}>{s.title}</span></span>
              <span className="muted">{s.about}</span>
            </li>
          );
        })}
      </ol>

      {me ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {SCREENS[me.role].map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="card block h-full transition-colors duration-150 hover:border-accent">
                <span className="h2 text-accent">{l.label}</span>
                <span className="muted mt-1 block">{l.about}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <div><Link href="/switch-user" className="btn">Pick a demo user</Link></div>}
    </main>
  );
}
