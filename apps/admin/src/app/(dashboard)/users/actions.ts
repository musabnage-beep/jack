'use server';

import { revalidatePath } from 'next/cache';
import { createStaffSchema, updateUserSchema, type UserDto } from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Everything an admin can do to an account.
 *
 * None of these decide anything: the API owns the last-admin guard, the
 * self-administration refusals and the role/branch pairing rule, and each one
 * comes back as a specific error code. This layer's whole job is to turn that
 * code into a sentence in Arabic and to say which screens are now stale.
 *
 * The refusals are named individually rather than falling through to the API's
 * English message, because "LAST_ADMIN_PROTECTED" is the one an admin is most
 * likely to hit and least likely to understand from a raw envelope.
 */
const REFUSALS: Record<string, string> = {
  LAST_ADMIN_PROTECTED: 'هذا آخر مشرف نشط. عيّن مشرفاً آخر قبل تعديل هذا الحساب.',
  SELF_ADMINISTRATION_REFUSED: 'لا يمكنك تنفيذ هذا الإجراء على حسابك أنت.',
  CUSTOMER_NOT_ADMINISTRABLE: 'حسابات العملاء لا تملك دوراً أو فرعاً أو كلمة مرور لتعديلها.',
};

/**
 * The house convention, read back: a 422 carries `details` and names a box, so
 * the branch selector can say "an employee must belong to a branch" under
 * itself; anything else is a state refusal and belongs in the banner.
 */
function toState(error: unknown): ActionState {
  if (error instanceof ApiError) {
    const fieldErrors = flattenDetails(error.details);
    return {
      error: REFUSALS[error.code] ?? error.message,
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

/**
 * The same treatment for the rules the schema can settle without a round trip -
 * chiefly the role/branch pairing, which is written once in `@jack/contracts`
 * and enforced again server-side, so both answers point at the same field.
 */
function fromZod(error: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && fieldErrors[field] === undefined) {
      fieldErrors[field] = issue.message;
    }
  }

  return {
    error: error.issues[0]?.message ?? 'بيانات غير صالحة.',
    message: null,
    fieldErrors,
  };
}

function refreshAccountScreens(id?: string): void {
  revalidatePath('/users');
  revalidatePath('/staff');
  if (id !== undefined) revalidatePath(`/staff/${id}`);
}

/* --------------------------------- creating -------------------------------- */

export async function createStaff(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const branchId = formText(formData, 'branchId');
  const phone = formText(formData, 'phone');

  const parsed = createStaffSchema.safeParse({
    role: formText(formData, 'role'),
    fullName: formText(formData, 'fullName'),
    email: formText(formData, 'email'),
    password: formText(formData, 'password'),
    // An empty box means "not given", which is allowed; a blank string is not.
    phone: phone.length === 0 ? null : phone,
    // Empty means "no branch", which is exactly what an admin must have.
    branchId: branchId.length === 0 ? null : branchId,
    locale: 'ar',
  });

  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<UserDto>('/users', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  refreshAccountScreens();
  return { error: null, message: 'تم إنشاء الحساب.' };
}

/* --------------------------------- editing --------------------------------- */

export async function updateUser(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الحساب.', message: null };

  const fullName = formText(formData, 'fullName');
  const email = formText(formData, 'email');
  const phone = formText(formData, 'phone');

  if (fullName.length === 0) return { error: 'أدخل الاسم الكامل.', message: null };

  /*
   * Presence, not emptiness, decides whether a field travels.
   *
   * The customer form has no role or branch inputs at all, and the API refuses
   * any request that carries either for a customer. Reading an absent field as
   * `null` would send `branchId: null` and turn a name correction into a
   * CUSTOMER_NOT_ADMINISTRABLE refusal.
   */
  const branchId = formData.has('branchId') ? formText(formData, 'branchId') : undefined;
  const role = formData.has('role') ? formText(formData, 'role') : undefined;

  const parsed = updateUserSchema.safeParse({
    fullName,
    ...(email.length === 0 ? {} : { email }),
    phone: phone.length === 0 ? null : phone,
    ...(role === undefined || role.length === 0 ? {} : { role }),
    ...(branchId === undefined ? {} : { branchId: branchId.length === 0 ? null : branchId }),
  });

  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<UserDto>(`/users/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  refreshAccountScreens(id);
  return { error: null, message: 'تم حفظ التعديلات.' };
}

/**
 * Suspending and reactivating are one action with a direction, because they are
 * the same `status` field and must never disagree about which value means what.
 */
export async function setUserStatus(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  const status = formText(formData, 'status');

  if (id.length === 0) return { error: 'تعذر تحديد الحساب.', message: null };
  if (status !== 'active' && status !== 'suspended') {
    return { error: 'حالة غير معروفة.', message: null };
  }

  try {
    await actionFetch<UserDto>(`/users/${id}`, { method: 'PATCH', body: { status } });
  } catch (error) {
    return toState(error);
  }

  refreshAccountScreens(id);
  return {
    error: null,
    message: status === 'suspended' ? 'تم إيقاف الحساب وإنهاء جلساته.' : 'تم تفعيل الحساب.',
  };
}

/**
 * Setting a password ends every other session the holder has, which is the
 * point: a password is reset because the old one is no longer trusted.
 */
export async function resetPassword(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  const newPassword = formText(formData, 'newPassword');

  if (id.length === 0) return { error: 'تعذر تحديد الحساب.', message: null };
  if (newPassword.length < 8) {
    return { error: 'كلمة المرور يجب ألا تقل عن ٨ أحرف.', message: null };
  }

  try {
    await actionFetch<null>(`/users/${id}/password`, { method: 'POST', body: { newPassword } });
  } catch (error) {
    return toState(error);
  }

  refreshAccountScreens(id);
  return { error: null, message: 'تم تعيين كلمة المرور وإنهاء جلسات الحساب الأخرى.' };
}

/**
 * A soft delete. The row stays for the orders that reference it, but the email
 * and phone are released so the same person can be registered again.
 */
export async function deleteUser(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الحساب.', message: null };

  try {
    await actionFetch<null>(`/users/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  refreshAccountScreens(id);
  return { error: null, message: 'تم حذف الحساب.' };
}
