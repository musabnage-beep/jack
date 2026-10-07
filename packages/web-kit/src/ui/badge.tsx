import type { ReactNode } from 'react';

import { cn } from './cn';

/**
 * A status pill.
 *
 * Every tone pairs a tinted surface with its darkened text colour, so the label
 * still passes contrast on the tint. Colour is never the only signal: the word
 * itself carries the meaning, which is what makes the board readable to someone
 * who cannot distinguish the tints.
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-muted text-text-secondary',
  info: 'bg-primary-surface text-on-primary-surface',
  success: 'bg-success-surface text-success',
  warning: 'bg-warning-surface text-warning',
  error: 'bg-error-surface text-error',
};

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}): ReactNode {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-pill px-md py-xxs text-xs font-semibold',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
