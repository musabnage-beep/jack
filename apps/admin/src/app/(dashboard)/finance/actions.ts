'use server';

import { revalidatePath } from 'next/cache';
import {
  createSettlementSchema,
  voidCollectionSchema,
  type CashSettlementDto,
  type CodCollectionDto,
} from '@jack/contracts';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * The two things anyone may do to a branch's cash, and nothing else.
 *
 * There is no action here that edits a collection, re-opens a settlement or
 * deletes either. The API has no route for any of them, and that is the design
 * rather than an omission: these rows exist so that tonight's count can be
 * checked against them next month, and a ledger somebody can tidy up is not
 * evidence of anything.
 *
 * Both actions name a branch explicitly. An admin has no branch of their own,
 * so the API cannot infer one from the token the way it does for an employee.
 */

/**
 * Counting a driver's cash in.
 *
 * The form carries a courier, a branch, and whatever was written on the slip.
 * It carries no amount, and `createSettlementSchema` has no field for one - the
 * server sums the collections it settles. An amount typed here would be an
 * amount somebody could type wrongly, and an understated settlement looks
 * exactly like a correct one.
 */
export async function settleCourier(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reference = formText(formData, 'reference');

  const parsed = createSettlementSchema.safeParse({
    courierId: formText(formData, 'courierId'),
    branchId: formText(formData, 'branchId'),
    ...(reference.length === 0 ? {} : { reference }),
  });
  if (!parsed.success) return { error: 'تعذر تحديد المندوب أو الفرع.', message: null };

  let settlement: CashSettlementDto;
  try {
    settlement = await actionFetch<CashSettlementDto>('/finance/settlements', {
      method: 'POST',
      body: parsed.data,
    });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/finance');
  return {
    error: null,
    message: `تم استلام ${settlement.collectionCount} تحصيل من ${settlement.courierName}.`,
  };
}

/**
 * Writing off one order's cash.
 *
 * The only write in this module that makes a figure smaller, which is why it is
 * here and not on the employee dashboard: a settlement says money arrived and
 * can be checked against a till, while this says a recorded debt is never
 * arriving and nothing will ever contradict it.
 *
 * The reason is required and has no default, enforced by the schema rather than
 * by a placeholder. A debt erased against a named person with nothing written
 * beside it is indistinguishable, a year later, from the money being taken.
 */
export async function voidCollection(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'collectionId');
  if (id.length === 0) return { error: 'تعذر تحديد التحصيل.', message: null };

  const parsed = voidCollectionSchema.safeParse({ reason: formText(formData, 'reason') });
  if (!parsed.success) {
    return {
      error: 'اكتب سبب الإلغاء، ثلاثة أحرف على الأقل.',
      message: null,
      fieldErrors: { reason: parsed.error.issues[0]?.message ?? 'سبب غير مقبول.' },
    };
  }

  let voided: CodCollectionDto;
  try {
    voided = await actionFetch<CodCollectionDto>(`/finance/collections/${id}/void`, {
      method: 'POST',
      body: parsed.data,
    });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/finance');
  return { error: null, message: `أُلغي تحصيل الطلب ${voided.orderNumber}.` };
}

/**
 * A refusal, said in the words the API used.
 *
 * `NOTHING_TO_SETTLE` and `COLLECTION_ALREADY_CLOSED` are both ordinary: two
 * people at one till pressed the same button, or a handover landed mid-count.
 * Passing the message through says so, and the one thing neither case may do is
 * retry - in both, something already succeeded.
 */
function toState(error: unknown): ActionState {
  if (error instanceof ApiError) return { error: error.message, message: null };
  throw error;
}
