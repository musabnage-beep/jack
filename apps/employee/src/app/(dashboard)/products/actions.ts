'use server';

import { revalidatePath } from 'next/cache';
import {
  MoneyError,
  sarToHalalas,
  setBranchProductSchema,
  type ProductDetail,
} from '@jack/contracts';

import { ApiError } from '@jack/web-kit';
import { formText } from '@jack/web-kit';
import { actionFetch, currentBranchId } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * The branch's own listing for a product: its price here, when to warn about
 * stock, and whether it can be sold at all today.
 *
 * The catalogue entry itself - name, images, category - belongs to the Admin
 * Dashboard, and the API refuses those fields to an employee. What a branch
 * genuinely owns is what this form edits.
 *
 * Price is entered in riyals because that is what is on the shelf label, and
 * converted to halalas here; the API stores and computes in halalas only.
 */
export async function saveBranchListing(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const branchId = await currentBranchId();
  if (branchId === null) {
    return { error: 'حسابك غير مرتبط بفرع، فلا يمكن تعديل التسعير.', message: null };
  }

  const productId = formData.get('productId');
  if (typeof productId !== 'string' || productId.length === 0) {
    return { error: 'تعذر تحديد المنتج.', message: null };
  }

  const rawPrice = formText(formData, 'price');
  // Empty means "inherit the catalogue price", which is not the same as free.
  let price: number | null = null;
  if (rawPrice.length > 0) {
    try {
      price = sarToHalalas(rawPrice);
    } catch (error) {
      if (error instanceof MoneyError) {
        return { error: 'أدخل سعراً صحيحاً بالريال.', message: null };
      }
      throw error;
    }
  }

  const parsed = setBranchProductSchema.safeParse({
    branchId,
    productId,
    price,
    lowStockThreshold: Number.parseInt(formText(formData, 'lowStockThreshold'), 10),
    isAvailable: formData.get('isAvailable') === 'on',
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.', message: null };
  }

  try {
    await actionFetch<ProductDetail>('/products/branch-listing', {
      method: 'PUT',
      body: parsed.data,
    });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message, message: null };
    throw error;
  }

  revalidatePath('/products');
  revalidatePath(`/products/${productId}`);
  revalidatePath('/inventory');

  return { error: null, message: 'تم حفظ بيانات المنتج في فرعك.' };
}
