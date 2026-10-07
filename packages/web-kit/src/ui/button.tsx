import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cn } from './cn';

/**
 * One button, four intents.
 *
 * Purple is the primary action and nothing else, so a screen offering six
 * things to do still says clearly which one it expects. `danger` is reserved for
 * the two actions a customer feels: cancelling and failing a delivery.
 *
 * The 48px minimum height is `MIN_TOUCH_TARGET` from the design tokens, not a
 * matter of taste: this dashboard is used on tablets on a shop counter, often by
 * someone holding a crate.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-pressed disabled:bg-primary-disabled disabled:text-text-disabled',
  secondary:
    'bg-surface text-text-primary border border-border hover:bg-surface-muted active:bg-primary-surface disabled:text-text-disabled',
  ghost:
    'bg-transparent text-text-secondary hover:bg-surface-muted hover:text-text-primary disabled:text-text-disabled',
  danger:
    'bg-error text-on-error hover:opacity-90 active:opacity-80 disabled:bg-primary-disabled disabled:text-text-disabled',
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  block?: boolean;
  children: ReactNode;
};

export function Button({
  variant = 'primary',
  block = false,
  className,
  type = 'button',
  children,
  ...rest
}: Props): ReactNode {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex min-h-[48px] items-center justify-center gap-sm rounded-md px-lg text-sm font-semibold',
        'transition-colors duration-fast disabled:cursor-not-allowed',
        VARIANTS[variant],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
