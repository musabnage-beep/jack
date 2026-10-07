'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * A sidebar destination.
 *
 * `aria-current="page"` is what actually tells a screen-reader user where they
 * are; the purple tint is only the sighted version of the same fact.
 */
export function NavLink({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: ReactNode;
}): ReactNode {
  const pathname = usePathname();
  // "/" must match exactly, or every page would light up the dashboard link.
  const active = href === '/' ? pathname === '/' : pathname.startsWith(href);

  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-[48px] items-center gap-md rounded-md px-lg text-sm font-medium transition-colors duration-fast',
        active
          ? 'bg-primary-surface text-on-primary-surface'
          : 'text-text-secondary hover:bg-surface-muted hover:text-text-primary',
      )}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
}
