'use server';

import { revalidatePath } from 'next/cache';
import { adjustStockSchema, type InventoryMovementRecord } from '@jack/contracts';

import { ApiError } from '@jack/web-kit';
import { formText } from '@jack/web-kit';
import { actionFetch, currentBranchId } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Moves stock through the ledger.
 *
 * The form sends a delta and a reason, never a new balance: every change has to
 * leave an auditable movement behind, and "why" is the part a stock take a month
 * from now depends on. `stock_take` is the single exception the API allows to
 * carry an absolute count, because a physical count is by nature absolute.
 *
 * The branch is read from the signed-in user, not from the form. A hidden input
 * naming a branch would be a hidden input someone could edit.
 */
export async function adjustStock(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const branchId = await currentBranchId();
  if (branchId === null) {
    return { error: 'حسابك غير مرتبط بفرع، فلا يمكن تعديل المخزون.', message: null };
  }

  const productId = formData.get('productId');
  if (typeof productId !== 'string' || productId.length === 0) {
    return { error: 'تعذر تحديد المنتج.', message: null };
  }

  const reason = formData.get('reason');
  const amount = Number.parseInt(formText(formData, 'amount'), 10);
  // The direction is a separate control, so the quantity itself is always
  // written as a plain positive number.
  if (!Number.isInteger(amount) || amount < 0) {
    return { error: 'أدخل كمية صحيحة.', message: null };
  }

  const note = formText(formData, 'note');

  // A stock take states the shelf's real count; everything else is a movement
  // relative to whatever the balance happens to be when it lands.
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
  revalidatePath('/');

  return {
    error: null,
    message: `تم التحديث: الرصيد الآن ${movement.quantityAfter}`,
  };
}
