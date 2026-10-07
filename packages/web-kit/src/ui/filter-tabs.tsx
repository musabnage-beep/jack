import Link from 'next/link';
import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * A row of filter pills, as links.
 *
 * The filter lives in the URL rather than in component state, which is what lets
 * a shift hand over by sending a link and lets the back button mean what it
 * says. `keep` carries the other filters through, so choosing a status does not
 * silently discard the search term the user had typed.
 *
 * `value: null` is the "all" pill; it is active exactly when nothing is selected.
 */
export type FilterTab = { value: string | null; label: string };

export function FilterTabs({
  basePath,
  name,
  tabs,
  current,
  keep = {},
  label,
}: {
  basePath: string;
  /** The query parameter these pills set. */
  name: string;
  tabs: readonly FilterTab[];
  current: string | undefined;
  keep?: Record<string, string | undefined>;
  label: string;
}): ReactNode {
  const href = (value: string | null): string => {
    const query = new URLSearchParams();
    for (const [key, kept] of Object.entries(keep)) {
      if (kept !== undefined && kept.length > 0) query.set(key, kept);
    }
    if (value !== null) query.set(name, value);
    const search = query.toString();
    return search.length > 0 ? `${basePath}?${search}` : basePath;
  };

  return (
    <nav aria-label={label} className="flex flex-wrap gap-sm">
      {tabs.map((tab) => {
        const active = tab.value === null ? current === undefined : current === tab.value;

        return (
          <Link
            key={tab.value ?? '__all__'}
            href={href(tab.value)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-[40px] items-center rounded-pill px-lg text-sm font-medium',
              active
                ? 'bg-primary text-on-primary'
                : 'border border-border bg-surface text-text-secondary hover:bg-surface-muted',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
