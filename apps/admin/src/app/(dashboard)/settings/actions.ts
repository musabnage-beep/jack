'use server';

import { revalidatePath } from 'next/cache';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import { settingKind } from '@/lib/settings';
import type { ActionState } from '@jack/web-kit';
import type { SettingRecord } from '@/lib/queries';

/**
 * Editing one runtime setting.
 *
 * A setting is JSON, and a form only ever submits text, so something has to
 * decide that "1500" means the number 1500 and "true" means the boolean. That
 * decision is made here from the value *already in the database*, fetched fresh
 * on every submit, rather than from a type the browser sent along. The money
 * engine reads `vat.basis_points` with `typeof value === 'number'` and silently
 * falls back to 15% when it is not one; a page that could post a string would be
 * a way to zero the store's tax configuration through a text box.
 *
 * Only the value moves. Keys, descriptions and the public flag are properties of
 * what the code reads, not of what an admin chose, so the API has no field for
 * them and neither does this form.
 */
export async function updateSetting(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const key = formText(formData, 'key');
  if (key.length === 0) return { error: 'تعذر تحديد الإعداد.', message: null };

  const settings = await actionFetch<SettingRecord[]>('/settings/manage');
  const existing = settings.find((setting) => setting.key === key);
  if (existing === undefined) {
    return { error: 'هذا الإعداد لم يعد موجوداً.', message: null };
  }

  const parsed = readValue(formData, existing.value);
  if ('error' in parsed)
    return { error: parsed.error, message: null, fieldErrors: { value: parsed.error } };

  try {
    await actionFetch<null>(`/settings/manage/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: { value: parsed.value },
    });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/settings');
  // The VAT rate and the cancellation window are read by the API on every
  // checkout and every stats query, so the figures already rendered elsewhere
  // in this dashboard were computed under the old value.
  revalidatePath('/');
  revalidatePath('/reports');
  return { error: null, message: 'تم حفظ الإعداد.' };
}

/* --------------------------------- reading --------------------------------- */

type Parsed = { value: unknown } | { error: string };

/**
 * The text in the box, read back as the type that is already stored.
 *
 * A number that will not parse is reported against the field rather than sent:
 * `NaN` is not valid JSON, and the API would answer 400 about a body the admin
 * never saw.
 */
function readValue(formData: FormData, current: unknown): Parsed {
  const raw = formText(formData, 'value');

  switch (settingKind(current)) {
    case 'boolean':
      // An unchecked box submits nothing, which is the `false` the API demands.
      return { value: formData.get('value') !== null };

    case 'number': {
      const numeric = Number(raw);
      if (raw.length === 0 || !Number.isFinite(numeric)) {
        return { error: 'أدخل رقماً صحيحاً.' };
      }
      return { value: numeric };
    }

    case 'text':
      if (raw.length === 0) return { error: 'لا يمكن ترك القيمة فارغة.' };
      return { value: raw };

    case 'list': {
      const entries = raw
        .split('\n')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      if (entries.length === 0) return { error: 'أدخل قيمة واحدة على الأقل، كل قيمة في سطر.' };
      return { value: entries };
    }

    case 'json':
      try {
        return { value: JSON.parse(raw) as unknown };
      } catch {
        return { error: 'قيمة JSON غير صالحة.' };
      }
  }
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
