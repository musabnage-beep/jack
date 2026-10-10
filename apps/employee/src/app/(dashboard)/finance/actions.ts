'use server';

import { revalidatePath } from 'next/cache';
import { createSettlementSchema, type CashSettlementDto } from '@jack/contracts';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Counting a driver's cash in.
 *
 * The only write this screen has. There is deliberately no action here that
 * edits a collection or undoes a settlement: both exist as rows precisely so
 * that tonight's count can be checked against them tomorrow, and a record that
 * can be tidied up is not evidence of anything.
 *
 * The form carries a courier and, optionally, whatever was written on the slip.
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
    ...(reference.length === 0 ? {} : { reference }),
  });
  if (!parsed.success) return { error: 'تعذر تحديد المندوب.', message: null };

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
 * A failed settlement, said in the words the API used.
 *
 * `NOTHING_TO_SETTLE` is the common one and is not really an error: two people
 * at one till both pressed the button, and the second press found nothing left
 * to settle. Passing the API's message through means the screen says so rather
 * than inventing a reason of its own - and the one thing it must never do is
 * retry, because the first press is what succeeded.
 */
function toState(error: unknown): ActionState {
  if (error instanceof ApiError) return { error: error.message, message: null };
  throw error;
}
