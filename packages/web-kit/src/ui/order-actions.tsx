'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';
import type { CourierDto, OrderAction } from '@jack/contracts';

import { Button } from './button';
import { ErrorNotice } from './states';
import { SelectField, TextAreaField } from './field';
import { emptyActionState } from '../lib/action-state';
import type { ActionState } from '../lib/action-state';
import {
  ACTION_REQUIRES_COURIER,
  ACTION_REQUIRES_REASON,
  DESTRUCTIVE_ACTIONS,
  ORDER_ACTION_LABELS,
} from '../lib/labels';

/**
 * The buttons that move an order forward.
 *
 * `actions` comes from the API's own reading of the shared state machine, so
 * this component never decides what is possible - it only decides how to ask.
 * Actions needing more than a click open a small form first: a courier must be
 * named before an order can be handed over, and a cancellation must carry a
 * reason, because "cancelled" with no explanation is useless to the customer who
 * calls about it tomorrow.
 *
 * The server action is a prop rather than an import so both dashboards can use
 * this: each has its own `'use server'` module, and each revalidates its own
 * paths afterwards.
 */
export function OrderActions({
  action,
  orderId,
  actions,
  couriers,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  orderId: string;
  actions: OrderAction[];
  couriers: CourierDto[];
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const [open, setOpen] = useState<OrderAction | null>(null);

  if (actions.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        لا توجد إجراءات متاحة على هذا الطلب في حالته الحالية.
      </p>
    );
  }

  const needsForm = (candidate: OrderAction): boolean =>
    ACTION_REQUIRES_COURIER.includes(candidate) || ACTION_REQUIRES_REASON.includes(candidate);

  return (
    <div className="space-y-lg">
      {state.error !== null && <ErrorNotice message={state.error} />}

      <div className="flex flex-wrap gap-sm">
        {actions.map((candidate) => {
          const destructive = DESTRUCTIVE_ACTIONS.includes(candidate);

          if (needsForm(candidate)) {
            return (
              <Button
                key={candidate}
                variant={destructive ? 'danger' : 'secondary'}
                aria-expanded={open === candidate}
                onClick={() => {
                  setOpen(open === candidate ? null : candidate);
                }}
              >
                {ORDER_ACTION_LABELS[candidate]}
              </Button>
            );
          }

          return (
            <form key={candidate} action={submit}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="action" value={candidate} />
              <ActionButton label={ORDER_ACTION_LABELS[candidate]} />
            </form>
          );
        })}
      </div>

      {open !== null && (
        <form
          action={submit}
          className="space-y-lg rounded-md border border-border bg-surface-muted p-lg"
        >
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="action" value={open} />

          {ACTION_REQUIRES_COURIER.includes(open) &&
            (couriers.length === 0 ? (
              <ErrorNotice message="لا يوجد مندوبون مسجّلون لهذا الفرع. أضِف مندوباً من لوحة الإدارة أولاً." />
            ) : (
              <SelectField id="courierId" label="المندوب" required defaultValue="">
                <option value="" disabled>
                  اختر المندوب
                </option>
                {couriers.map((courier) => (
                  <option key={courier.id} value={courier.id}>
                    {courier.name} — {courier.phone}
                  </option>
                ))}
              </SelectField>
            ))}

          {ACTION_REQUIRES_REASON.includes(open) && (
            <TextAreaField
              id="reason"
              label="السبب"
              rows={3}
              required
              maxLength={300}
              hint="يُسجَّل مع الطلب ويظهر لمن يراجعه لاحقاً."
            />
          )}

          <div className="flex gap-sm">
            <ActionButton
              label={ORDER_ACTION_LABELS[open]}
              variant={DESTRUCTIVE_ACTIONS.includes(open) ? 'danger' : 'primary'}
              disabled={ACTION_REQUIRES_COURIER.includes(open) && couriers.length === 0}
            />
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(null);
              }}
            >
              تراجع
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * Disabled while the action is in flight.
 *
 * Without this a double-click sends two transitions; the second is refused by
 * the state machine, but the person still sees an error for having been quick.
 */
function ActionButton({
  label,
  variant = 'primary',
  disabled = false,
}: {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
}): ReactNode {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant={variant} disabled={pending || disabled}>
      {pending ? 'جارٍ التنفيذ…' : label}
    </Button>
  );
}
