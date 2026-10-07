'use server';

import { revalidatePath } from 'next/cache';
import {
  MoneyError,
  sarToHalalas,
  updateBranchSettingsSchema,
  type BranchDetail,
  type BranchHours,
} from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * What a branch manager may change about their own branch.
 *
 * Narrower than the admin's branch form by design, and narrow in the schema
 * rather than in the markup: `updateBranchSettingsSchema` is a pick of the
 * operational fields, and Zod strips what it does not name. A hand-crafted
 * request carrying `isActive`, `code` or new coordinates therefore loses them
 * here, and the API applies the same schema again behind
 * `PATCH /branches/:id/settings`, which also re-checks that the id is the
 * caller's own branch.
 *
 * Money arrives as riyals because that is what a person types, and is converted
 * to halalas once, here.
 */

/** 0 = Sunday, matching `branchHoursSchema`; Friday is the Saudi weekend day. */
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export async function updateBranchSettings(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد الفرع.', message: null };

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

  let fields: Record<string, unknown>;
  try {
    fields = {
      phone: formText(formData, 'phone'),
      deliveryRadiusMeters: Number(formText(formData, 'deliveryRadiusMeters')),
      deliveryFee: sarToHalalas(formText(formData, 'deliveryFee')),
      // Empty means "no free delivery at any basket size", which is a real
      // setting and not a missing one.
      freeDeliveryThreshold: threshold.length === 0 ? null : sarToHalalas(threshold),
      minimumOrderAmount: sarToHalalas(formText(formData, 'minimumOrderAmount')),
      preparationMinutes: Number(formText(formData, 'preparationMinutes')),
      hours,
    };
  } catch (error) {
    if (error instanceof MoneyError) {
      return { error: 'أدخل المبالغ بالريال، بأرقام صحيحة.', message: null };
    }
    throw error;
  }

  const parsed = updateBranchSettingsSchema.safeParse(fields);
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<BranchDetail>(`/branches/${id}/settings`, {
      method: 'PATCH',
      body: parsed.data,
    });
  } catch (error) {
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

  revalidatePath('/branch');
  return { error: null, message: 'تم حفظ إعدادات الفرع.' };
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
 * `hours.3.opensAt` is reported against the input that produced it, so a bad
 * Wednesday is marked on Wednesday rather than at an index nobody can see.
 */
function fromZod(error: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const [head, second, third] = issue.path;
    if (typeof head !== 'string') continue;

    const field =
      head === 'hours' && typeof third === 'string' ? `${third}-${String(second)}` : head;
    if (fieldErrors[field] === undefined) fieldErrors[field] = issue.message;
  }

  const first = error.issues[0];
  const dayName =
    first !== undefined && first.path[0] === 'hours' && typeof first.path[1] === 'number'
      ? DAY_NAMES[first.path[1]]
      : undefined;

  return {
    error:
      first === undefined
        ? 'راجع الحقول المميّزة بالأحمر.'
        : dayName === undefined
          ? first.message
          : `${dayName}: ${first.message}`,
    message: null,
    fieldErrors,
  };
}
