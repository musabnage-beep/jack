'use client';

import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import type { ActionState } from '../lib/action-state';

import { Button } from './button';
import { ErrorNotice } from './states';
import type { ButtonVariant } from './button';

/**
 * The two halves every action form needs: somewhere for the server to answer,
 * and a submit button that stops accepting clicks while it waits.
 */

export function FormFeedback({ state }: { state: ActionState }): ReactNode {
  if (state.error !== null) return <ErrorNotice message={state.error} />;

  if (state.message !== null) {
    return (
      <p
        role="status"
        className="rounded-md border border-success bg-success-surface px-lg py-md text-sm font-medium text-success"
      >
        {state.message}
      </p>
    );
  }

  return null;
}

/**
 * Disabled while in flight.
 *
 * Without it a double-click sends the adjustment twice, and the second one is
 * not refused - it is a second, real movement of stock.
 */
export function SubmitButton({
  label,
  pendingLabel = 'جارٍ الحفظ…',
  variant = 'primary',
  disabled = false,
}: {
  label: string;
  pendingLabel?: string;
  variant?: ButtonVariant;
  disabled?: boolean;
}): ReactNode {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant={variant} disabled={pending || disabled}>
      {pending ? pendingLabel : label}
    </Button>
  );
}
