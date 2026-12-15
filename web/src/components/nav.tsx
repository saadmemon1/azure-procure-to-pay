'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

// Top navigation: the longest matching href is the current screen (/finance/bank-changes beats /finance).
export function Nav({ links }: { links: { href: string; label: string }[] }) {
  const path = usePathname();
  const here = links.filter((l) => path === l.href || path.startsWith(`${l.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav aria-label="Your screens" className="flex flex-wrap gap-x-5">
      {links.map((l) => (
        <Link key={l.href} href={l.href} aria-current={l.href === here ? 'page' : undefined} className="nav-link">{l.label}</Link>
      ))}
    </nav>
  );
}
