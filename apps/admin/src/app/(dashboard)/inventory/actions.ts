'use server';

import { revalidatePath } from 'next/cache';
import { adjustStockSchema, type InventoryMovementRecord } from '@jack/contracts';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Moving stock through the ledger, as an admin.
 *
 * Identical in substance to the employee's version with one difference: the
 * branch comes from the form rather than from the signed-in user, because an
 * admin has no branch of their own and the shelf being counted is always a
 * particular branch's. That is not a weaker check - the API authorises the
 * branch against the caller either way, and an employee naming someone else's
 * branch is still refused.
 *
 * The form sends a delta and a reason, never a new balance. `stock_take` is the
 * one reason permitted to carry an absolute count, because a physical count is
 * by nature absolute.
 */
export async function adjustStock(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const branchId = formText(formData, 'branchId');
  const productId = formText(formData, 'productId');
  if (branchId.length === 0 || productId.length === 0) {
    return { error: 'تعذر تحديد المنتج أو الفرع.', message: null };
  }

  const reason = formData.get('reason');
  // The direction is a separate control, so the quantity itself is always
  // written as a plain positive number.
  const amount = Number.parseInt(formText(formData, 'amount'), 10);
  if (!Number.isInteger(amount) || amount < 0) {
    return { error: 'أدخل كمية صحيحة.', message: null };
  }

  const note = formText(formData, 'note');

  const parsed = adjustStockSchema.safeParse({
    branchId,
    productId,
    reason,
    ...(reason === 'stock_take'
      ? { absoluteQuantity: amount }
      : { delta: formData.get('direction') === 'out' ? -amount : amount }),
    ...(note.length === 0 ? {} : { note }),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.', message: null };
  }

  let movement: InventoryMovementRecord;
  try {
    movement = await actionFetch<InventoryMovementRecord>('/inventory/adjust', {
      method: 'POST',
      body: parsed.data,
    });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message, message: null };
    throw error;
  }

  revalidatePath('/inventory');
  revalidatePath('/products');
  revalidatePath(`/products/${productId}`);

  return { error: null, message: `تم التحديث: الرصيد الآن ${movement.quantityAfter}` };
}
