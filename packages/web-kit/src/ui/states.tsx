import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * The three answers a panel can give when it has no rows to show.
 *
 * They are kept together because they are so easily confused, and confusing them
 * is what produces a dashboard that says "no orders" when the truth is "we could
 * not ask". An empty queue is good news; a failed request is not.
 */

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col items-center justify-center gap-sm px-xl py-6xl text-center">
      <p className="text-md font-semibold text-text-primary">{title}</p>
      {description !== undefined && (
        <p className="max-w-md text-sm text-text-secondary">{description}</p>
      )}
      {action !== undefined && <div className="mt-md">{action}</div>}
    </div>
  );
}

export function ErrorNotice({
  message,
  action,
  className,
}: {
  message: string;
  action?: ReactNode;
  className?: string;
}): ReactNode {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start justify-between gap-lg rounded-md border border-error bg-error-surface px-lg py-md',
        className,
      )}
    >
      <p className="text-sm font-medium text-error">{message}</p>
      {action}
    </div>
  );
}

/**
 * A skeleton, not a spinner.
 *
 * A spinner says "something is happening"; a skeleton says "a table is coming
 * and it will be about this big", which stops the page jumping when it arrives.
 */
export function SkeletonRows({ rows = 5 }: { rows?: number }): ReactNode {
  return (
    <div className="space-y-sm p-lg" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="h-[56px] animate-pulse rounded-md bg-skeleton" />
      ))}
    </div>
  );
}
