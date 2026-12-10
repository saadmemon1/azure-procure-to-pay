import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth';

const SCREENS: Partial<Record<string, { href: string; label: string }[]>> = {
  requester: [{ href: '/requester', label: 'Purchase requisitions' }],
  procurement: [{ href: '/procurement', label: 'Requisitions and RFQs' }],
  warehouse: [{ href: '/warehouse', label: 'Goods receiving (GRN)' }],
  finance: [{ href: '/finance', label: 'Accounts payable (invoice queue)' }, { href: '/finance/bank-changes', label: 'Bank change requests' }],
  vendor: [
    { href: '/vendor', label: 'RFQ inbox' }, { href: '/vendor/deliveries', label: 'Deliveries (delivery challans)' },
    { href: '/vendor/invoices', label: 'Invoices and bank details' },
  ],
};

export default async function Home() {
  const me = await getCurrentUser();
  if (!me) {
    return (
      <main className="page">
        <h1 className="h1">NB Procure-to-Pay</h1>
        <p>Not signed in. <Link href="/switch-user" className="link">Pick a demo user</Link>.</p>
      </main>
    );
  }
  const links = SCREENS[me.role];
  return (
    <main className="page">
      <h1 className="h1">Welcome, {me.displayName}</h1>
      <p className="muted">Role: {me.role}</p>
      {links ? (
        <ul className="list-disc pl-6">
          {links.map((l) => <li key={l.href}><Link href={l.href} className="link">{l.label}</Link></li>)}
        </ul>
      ) : <p>No screens for this role yet.</p>}
    </main>
  );
}
