'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const LINKS = [
  // u5-face: the dashboard is the home screen, so it is the first way in.
  { href: '/', label: 'This week' },
  { href: '/queue', label: 'Queue' },
  { href: '/sales', label: 'Sales' },
  { href: '/weekly', label: 'Weekly read' },
  { href: '/activity', label: 'Activity' },
  { href: '/connection', label: 'Connection' },
  { href: '/settings', label: 'Settings' },
];

export function NavLinks(): ReactNode {
  const pathname = usePathname();
  return (
    <nav className="shell__nav" aria-label="Main">
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={pathname === link.href ? 'page' : undefined}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
