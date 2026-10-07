'use server';

import { revalidatePath } from 'next/cache';
import { orderActionSchema, type OrderDto } from '@jack/contracts';

import { ApiError, emptyActionState } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Advances an order.
 *
 * The form names an *action*, never a target status: the server resolves the
 * transition through the shared state machine, so a stale tab cannot invent a
 * state and two people pressing at once cannot both win. A 409 back from the API
 * means exactly that - someone else moved first - and is reported as such rather
 * than as a failure of whoever pressed second.
 *
 * An admin may act on any branch's order, which is the only difference from the
 * employee's version of this, and it is the API that decides it.
 */
export async function runOrderAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const orderId = formData.get('orderId');
  if (typeof orderId !== 'string' || orderId.length === 0) {
    return { error: 'تعذر تحديد الطلب.', message: null };
  }

  const parsed = orderActionSchema.safeParse({
    action: formData.get('action'),
    courierId: emptyToNull(formData.get('courierId')),
    note: emptyToNull(formData.get('note')),
    reason: emptyToNull(formData.get('reason')),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'طلب غير صالح.', message: null };
  }

  try {
    await actionFetch<OrderDto>(`/orders/manage/${orderId}/actions`, {
      method: 'POST',
      body: parsed.data,
    });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message, message: null };
    throw error;
  }

  // The board's counts, the order's own timeline and the home screen's figures
  // all changed.
  revalidatePath('/orders');
  revalidatePath(`/orders/${orderId}`);
  revalidatePath('/');
  revalidatePath('/reports');

  return emptyActionState;
}

/** An untouched optional input arrives as "", which is not the same as "not given". */
function emptyToNull(value: FormDataEntryValue | null): string | null | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
