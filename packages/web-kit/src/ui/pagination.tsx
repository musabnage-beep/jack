import Link from 'next/link';
import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * Page controls as real links.
 *
 * Links, not buttons, so a page can be bookmarked, opened in a new tab and
 * restored by the back button. The current page is stated in words as well,
 * because "3 من 12" is the part people actually read.
 */
export function Pagination({
  basePath,
  params,
  page,
  totalPages,
  total,
}: {
  basePath: string;
  params: Record<string, string | undefined>;
  page: number;
  totalPages: number;
  total: number;
}): ReactNode {
  if (total === 0) return null;

  const href = (target: number): string => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value.length > 0) search.set(key, value);
    }
    if (target > 1) search.set('page', String(target));
    const query = search.toString();
    return query.length > 0 ? `${basePath}?${query}` : basePath;
  };

  return (
    <nav
      aria-label="ترقيم الصفحات"
      className="flex items-center justify-between gap-lg border-t border-divider px-xl py-md"
    >
      <p className="text-xs text-text-secondary">
        صفحة {page} من {Math.max(totalPages, 1)} — {total} سجل
      </p>

      <div className="flex gap-sm">
        <PageLink href={href(page - 1)} disabled={page <= 1}>
          السابق
        </PageLink>
        <PageLink href={href(page + 1)} disabled={page >= totalPages}>
          التالي
        </PageLink>
      </div>
    </nav>
  );
}

function PageLink({
  href,
  disabled,
  children,
}: {
  href: string;
  disabled: boolean;
  children: ReactNode;
}): ReactNode {
  const classes = cn(
    'inline-flex min-h-[48px] items-center rounded-md border px-lg text-sm font-medium',
    disabled
      ? 'cursor-not-allowed border-border bg-surface-muted text-text-disabled'
      : 'border-border bg-surface text-text-primary hover:bg-surface-muted',
  );

  // A dead link is announced as disabled rather than silently doing nothing.
  if (disabled) {
    return (
      <span aria-disabled="true" className={classes}>
        {children}
      </span>
    );
  }

  return (
    <Link href={href} className={classes}>
      {children}
    </Link>
  );
}
