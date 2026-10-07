'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  MoneyError,
  createCouponSchema,
  percentToBasisPoints,
  sarToHalalas,
  updateCouponSchema,
  type CouponDto,
  type DiscountType,
} from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText, riyadhInputToIso } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Issuing and amending a coupon.
 *
 * Nothing here decides a discount. The API re-checks the window, the usage
 * counters, the branch list and the minimum basket at the moment a customer
 * applies the code, so this screen only says what the coupon *is* - and says it
 * in the units the API stores rather than the ones a person types.
 *
 * Three conversions happen once, here, and never again:
 *   - a percentage typed as `15` becomes `1500` basis points;
 *   - a fixed discount, a cap and a minimum typed in riyals become halalas;
 *   - a `datetime-local` box, which carries no zone, is read as Riyadh time.
 *
 * The code and the discount type are set at creation and never after. A customer
 * who has been told what "SAVE10" means should not find it redefined underneath
 * them; retiring the coupon and issuing a new one is the honest move, and the
 * contract's own update schema enforces it.
 */

export async function createCoupon(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const discountType = readDiscountType(formData);
  const fields = readFields(formData, discountType);
  if ('error' in fields) return fields.error;

  const parsed = createCouponSchema.safeParse({
    ...fields.value,
    code: formText(formData, 'code'),
    discountType,
  });
  if (!parsed.success) return fromZod(parsed.error);

  let created: CouponDto;
  try {
    created = await actionFetch<CouponDto>('/coupons', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/coupons');
  redirect(`/coupons/${created.id}`);
}

export async function updateCoupon(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الكوبون.', message: null };

  // The type still arrives, hidden, because it is what says whether the value in
  // the discount box is a percentage or an amount. It is read and then dropped:
  // the update schema has no field for it.
  const fields = readFields(formData, readDiscountType(formData));
  if ('error' in fields) return fields.error;

  const parsed = updateCouponSchema.safeParse(fields.value);
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<CouponDto>(`/coupons/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/coupons');
  revalidatePath(`/coupons/${id}`);
  return { error: null, message: 'تم حفظ الكوبون.' };
}

/**
 * Withdrawing a coupon.
 *
 * The API soft-deletes: past orders record the code they were discounted by, and
 * a hard delete would leave those totals unexplainable. Deactivating is usually
 * what an admin means, which is why the form says so before it asks.
 */
export async function deleteCoupon(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الكوبون.', message: null };

  try {
    await actionFetch<null>(`/coupons/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/coupons');
  redirect('/coupons');
}

/* --------------------------------- reading --------------------------------- */

type Fields = Record<string, unknown>;

function readDiscountType(formData: FormData): DiscountType {
  return formText(formData, 'discountType') === 'fixed' ? 'fixed' : 'percentage';
}

/** Everything except `code` and `discountType`, which only creation accepts. */
function readFields(
  formData: FormData,
  discountType: DiscountType,
): { value: Fields } | { error: ActionState } {
  const cap = formText(formData, 'maxDiscountAmount');
  const usageLimit = formText(formData, 'usageLimit');

  try {
    return {
      value: {
        discountValue: readDiscountValue(formData, discountType),
        // A cap only bounds a percentage; on a fixed discount it would be a
        // ceiling on a number that is already the ceiling. Empty means uncapped,
        // which is a real answer and not a missing one.
        maxDiscountAmount: discountType === 'fixed' || cap.length === 0 ? null : sarToHalalas(cap),
        minOrderAmount: sarToHalalas(formText(formData, 'minOrderAmount') || '0'),
        startsAt: readInstant(formData, 'startsAt'),
        endsAt: readInstant(formData, 'endsAt'),
        // Empty means unlimited redemptions across all customers, as distinct
        // from the per-customer limit below, which always has a number.
        usageLimit: usageLimit.length === 0 ? null : Number(usageLimit),
        perUserLimit: Number(formText(formData, 'perUserLimit') || '1'),
        // No box ticked means every branch, which is what the contract's empty
        // array says. It is the common case, so it is also the default.
        branchIds: formData.getAll('branchIds').filter((v): v is string => typeof v === 'string'),
        isActive: formData.get('isActive') !== null,
      },
    };
  } catch (error) {
    if (error instanceof MoneyError) {
      return {
        error: { error: 'أدخل النسبة والمبالغ بأرقام صحيحة؛ المبالغ بالريال.', message: null },
      };
    }
    throw error;
  }
}

/**
 * The discount box means two different things, and the type says which.
 *
 * `15` under a percentage is 1500 basis points; `15` under a fixed discount is
 * 1500 halalas. The two units coincide numerically by accident of both being
 * hundredths, and each has its own converter in `@jack/contracts` so that
 * neither is ever done by hand here.
 */
function readDiscountValue(formData: FormData, discountType: DiscountType): number {
  const raw = formText(formData, 'discountValue');
  return discountType === 'fixed' ? sarToHalalas(raw) : percentToBasisPoints(raw);
}

/**
 * Kept as the raw text when it will not parse, so Zod reports "Invalid datetime"
 * against the box the admin can see rather than against a silent `undefined`.
 */
function readInstant(formData: FormData, field: string): string {
  const local = formText(formData, field);
  return riyadhInputToIso(local) ?? local;
}

/* -------------------------------- reporting -------------------------------- */

function toState(error: unknown): ActionState {
  if (error instanceof ApiError) {
    const fieldErrors = flattenDetails(error.details);
    return {
      error: error.message,
      message: null,
      ...(fieldErrors === null ? {} : { fieldErrors }),
    };
  }
  throw error;
}

function flattenDetails(details: Record<string, string[]> | null): Record<string, string> | null {
  if (details === null) return null;

  const flat: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details)) {
    const first = messages[0];
    if (first !== undefined) flat[field] = first;
  }
  return Object.keys(flat).length === 0 ? null : flat;
}

function fromZod(error: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const [head] = issue.path;
    if (typeof head !== 'string') continue;
    if (fieldErrors[head] === undefined) fieldErrors[head] = issue.message;
  }

  return {
    error: error.issues[0]?.message ?? 'راجع الحقول المميّزة بالأحمر.',
    message: null,
    fieldErrors,
  };
}
