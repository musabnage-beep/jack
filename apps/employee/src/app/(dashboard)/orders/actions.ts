'use server';

import { revalidatePath } from 'next/cache';
import {
  actOnDeliveryIssueSchema,
  orderActionSchema,
  type DeliveryIssueDto,
  type OrderDto,
} from '@jack/contracts';

import { ApiError, formText } from '@jack/web-kit';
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

/**
 * Answers a driver's report, and does nothing to the order.
 *
 * Worth being explicit about, because the obvious shortcut is right here: this
 * action has the order id in its hand and could cancel it in two more lines. It
 * must not. A driver reporting "العنوان غير صحيح" has told the branch a fact;
 * whether the delivery goes ahead is a decision somebody makes with the
 * customer on the phone, through `runOrderAction`, with that function's reason
 * field and audit trail. Collapsing the two would cancel orders on the strength
 * of a doorbell.
 *
 * The `orderId` carried through the form is used for nothing but
 * `revalidatePath`. The API identifies the report by its own id and re-reads
 * which order and branch it belongs to, so a tampered field cannot move a
 * report between orders - only make this process refresh the wrong page.
 */
export async function answerDeliveryIssue(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const issueId = formData.get('issueId');
  if (typeof issueId !== 'string' || issueId.length === 0) {
    return { error: 'تعذر تحديد البلاغ.', message: null };
  }

  const status = formData.get('status');

  const parsed = actOnDeliveryIssueSchema.safeParse({
    status,
    // Omitted rather than empty when acknowledging: the schema is a
    // discriminated union whose `acknowledged` branch refuses a `resolution`
    // outright, which is the rule that keeps "I have this" from quietly
    // becoming "and here is the answer".
    ...(status === 'resolved' ? { resolution: formText(formData, 'resolution') } : {}),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'طلب غير صالح.', message: null };
  }

  try {
    await actionFetch<DeliveryIssueDto>(`/delivery-issues/${issueId}/actions`, {
      method: 'POST',
      body: parsed.data,
    });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message, message: null };
    throw error;
  }

  const orderId = formData.get('orderId');
  if (typeof orderId === 'string' && orderId.length > 0) {
    revalidatePath(`/orders/${orderId}`);
  }
  // The home screen carries the branch's unanswered reports.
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
