import Link from 'next/link';
import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * One number, labelled.
 *
 * The label sits above the value so the eye reads what it is before how big it
 * is; a grid of bare numerals is a grid nobody can act on. When `href` is given
 * the whole tile becomes the link, because a count of waiting orders is only
 * useful if it takes you to them.
 */
export function Stat({
  label,
  value,
  hint,
  href,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  href?: string;
  tone?: 'neutral' | 'primary' | 'warning' | 'success';
}): ReactNode {
  const body = (
    <>
      <p className="text-xs font-medium text-text-secondary">{label}</p>
      <p className={cn('mt-xs text-2xl font-bold', VALUE_TONES[tone])}>{value}</p>
      {hint !== undefined && <p className="mt-xxs text-xs text-text-tertiary">{hint}</p>}
    </>
  );

  const shell = cn(
    'block rounded-lg border border-border bg-surface px-xl py-lg shadow-xs',
    href !== undefined && 'hover:bg-surface-muted',
  );

  return href === undefined ? (
    <div className={shell}>{body}</div>
  ) : (
    <Link href={href} className={shell}>
      {body}
    </Link>
  );
}

const VALUE_TONES: Record<'neutral' | 'primary' | 'warning' | 'success', string> = {
  neutral: 'text-text-primary',
  primary: 'text-primary',
  warning: 'text-warning',
  success: 'text-success',
};
