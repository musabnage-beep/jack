'use server';

import { revalidatePath } from 'next/cache';
import { orderActionSchema, type OrderDto } from '@jack/contracts';

import { ApiError } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import { emptyActionState, type ActionState } from '@jack/web-kit';

/**
 * Advances an order.
 *
 * The form names an *action*, never a target status: the server resolves the
 * transition through the shared state machine, so a stale tab cannot invent a
 * state and two employees pressing at once cannot both win. A 409 back from the
 * API means exactly that - someone else moved first - and is reported as such
 * rather than as a failure of the person who pressed second.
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

  // The board's counts and the order's own timeline both changed.
  revalidatePath('/orders');
  revalidatePath(`/orders/${orderId}`);
  revalidatePath('/');

  return emptyActionState;
}

/** An untouched optional input arrives as "", which is not the same as "not given". */
function emptyToNull(value: FormDataEntryValue | null): string | null | undefined {
  if (value === null) return undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
