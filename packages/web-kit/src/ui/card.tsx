import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * A panel. Surface plus a hairline border, never a heavy shadow: the design
 * system leans on separation rather than elevation, so a screen with nine panels
 * does not look like nine floating cards.
 */
export function Card({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'li';
}): ReactNode {
  return (
    <Tag className={cn('rounded-lg border border-border bg-surface shadow-xs', className)}>
      {children}
    </Tag>
  );
}

export function CardHeader({
  title,
  action,
  description,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <div className="flex items-start justify-between gap-lg border-b border-divider px-xl py-lg">
      <div>
        <h2 className="text-md font-semibold text-text-primary">{title}</h2>
        {description !== undefined && (
          <p className="mt-xxs text-sm text-text-secondary">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}
