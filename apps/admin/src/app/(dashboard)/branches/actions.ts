'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  MoneyError,
  createBranchSchema,
  sarToHalalas,
  updateBranchSchema,
  type BranchDetail,
  type BranchHours,
} from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * Creating and editing a branch.
 *
 * A branch is the unit every other rule hangs off: stock is counted per branch,
 * an employee answers for exactly one, and the delivery fee, free-delivery
 * threshold, minimum order and coverage radius here are what the API charges
 * with. Nothing on this screen is cosmetic, so nothing here is trusted - the
 * whole payload is re-validated by the same schema the API applies.
 *
 * Money arrives from the form as riyals because that is what a person types.
 * It is converted to halalas once, here, and never rendered back into a
 * calculation.
 */

/** 0 = Sunday, matching `branchHoursSchema`; Friday is the Saudi weekend day. */
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export async function createBranch(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const fields = readFields(formData);
  if ('error' in fields) return fields.error;

  const parsed = createBranchSchema.safeParse({
    ...fields.value,
    code: formText(formData, 'code'),
  });
  if (!parsed.success) return fromZod(parsed.error);

  let created: BranchDetail;
  try {
    created = await actionFetch<BranchDetail>('/branches', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/branches');
  redirect(`/branches/${created.id}`);
}

export async function updateBranch(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الفرع.', message: null };

  const fields = readFields(formData);
  if ('error' in fields) return fields.error;

  // `code` is omitted from the update schema on purpose: it is printed on
  // paperwork and referenced by staff, so it is fixed once at creation.
  const parsed = updateBranchSchema.safeParse(fields.value);
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<BranchDetail>(`/branches/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/branches');
  revalidatePath(`/branches/${id}`);
  return { error: null, message: 'تم حفظ الفرع.' };
}

/**
 * Retiring a branch, not erasing it.
 *
 * The API soft-deletes, because past orders name this branch and a hard delete
 * would orphan them. Deactivating instead of deleting is usually what an admin
 * actually wants, which is why the form says so.
 */
export async function deleteBranch(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الفرع.', message: null };

  try {
    await actionFetch<null>(`/branches/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/branches');
  redirect('/branches');
}

/* --------------------------------- reading --------------------------------- */

type Fields = Record<string, unknown>;

/**
 * Everything except `code`, which only creation accepts.
 *
 * Returned as a tagged result rather than thrown, because a mistyped riyal
 * amount is a form error the admin can fix, not an exception.
 */
function readFields(formData: FormData): { value: Fields } | { error: ActionState } {
  const hours: BranchHours[] = [];
  for (let day = 0; day < 7; day += 1) {
    hours.push({
      dayOfWeek: day,
      opensAt: formText(formData, `opensAt-${day}`),
      closesAt: formText(formData, `closesAt-${day}`),
      isClosed: formData.get(`isClosed-${day}`) !== null,
    });
  }

  const threshold = formText(formData, 'freeDeliveryThreshold');

  try {
    return {
      value: {
        // Arabic is the store's language and is required; English is optional at
        // launch, so an empty box is `null` rather than a blank string the
        // schema would reject.
        name: localized(formData, 'name'),
        address: localized(formData, 'address'),
        city: localized(formData, 'city'),
        phone: formText(formData, 'phone'),
        coordinates: {
          latitude: Number(formText(formData, 'latitude')),
          longitude: Number(formText(formData, 'longitude')),
        },
        deliveryRadiusMeters: Number(formText(formData, 'deliveryRadiusMeters')),
        deliveryFee: sarToHalalas(formText(formData, 'deliveryFee')),
        // Empty means "no free delivery at any basket size", which is a real
        // setting and not a missing one.
        freeDeliveryThreshold: threshold.length === 0 ? null : sarToHalalas(threshold),
        minimumOrderAmount: sarToHalalas(formText(formData, 'minimumOrderAmount')),
        preparationMinutes: Number(formText(formData, 'preparationMinutes')),
        isActive: formData.get('isActive') !== null,
        hours,
      },
    };
  } catch (error) {
    if (error instanceof MoneyError) {
      return { error: { error: 'أدخل المبالغ بالريال، بأرقام صحيحة.', message: null } };
    }
    throw error;
  }
}

function localized(formData: FormData, field: string): { ar: string; en: string | null } {
  const en = formText(formData, `${field}En`);
  return { ar: formText(formData, `${field}Ar`), en: en.length === 0 ? null : en };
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

/**
 * Nested paths are flattened to the input's own name, so `name.ar` lands under
 * the Arabic name box and `hours.3.opensAt` names the day it belongs to rather
 * than pointing at an index nobody can see.
 */
function fromZod(error: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const field = fieldName(issue.path);
    if (field !== null && fieldErrors[field] === undefined) fieldErrors[field] = issue.message;
  }

  return {
    error: firstMessage(error) ?? 'راجع الحقول المميّزة بالأحمر.',
    message: null,
    fieldErrors,
  };
}

function fieldName(path: readonly (string | number)[]): string | null {
  const [head, second, third] = path;
  if (typeof head !== 'string') return null;

  if (head === 'hours') return typeof third === 'string' ? `${third}-${String(second)}` : 'hours';
  if (head === 'coordinates') return typeof second === 'string' ? second : head;
  if (typeof second === 'string') {
    // `name.ar` -> `nameAr`, matching the input that produced it.
    return `${head}${second.charAt(0).toUpperCase()}${second.slice(1)}`;
  }
  return head;
}

function firstMessage(error: ZodError): string | null {
  const issue = error.issues[0];
  if (issue === undefined) return null;

  const [head, second] = issue.path;
  if (head === 'hours' && typeof second === 'number') {
    return `${DAY_NAMES[second] ?? ''}: ${issue.message}`;
  }
  return issue.message;
}
