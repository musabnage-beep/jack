'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createCourierSchema, updateCourierSchema, type CourierDto } from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * The people who carry deliveries, as reference data.
 *
 * A courier has no account, no app and no login: nothing in this system ever
 * authenticates as one. These rows exist so that an employee marking an order
 * as collected can record *who* collected it, which is what turns a status
 * change into something anyone can follow up on afterwards.
 *
 * The branch is set once, at creation, and the update schema has no field for
 * it. Moving a courier between branches would silently rewrite who carried past
 * deliveries at the branch they left; retiring the row and adding them at the
 * new branch keeps both histories true.
 */

export async function createCourier(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = createCourierSchema.safeParse({
    ...readFields(formData),
    branchId: formText(formData, 'branchId'),
  });
  if (!parsed.success) return fromZod(parsed.error);

  let created: CourierDto;
  try {
    created = await actionFetch<CourierDto>('/couriers', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/couriers');
  redirect(`/couriers/${created.id}`);
}

export async function updateCourier(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد المندوب.', message: null };

  const parsed = updateCourierSchema.safeParse(readFields(formData));
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<CourierDto>(`/couriers/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  refresh(id);
  return { error: null, message: 'تم حفظ بيانات المندوب.' };
}

/**
 * Removing a courier from the roster.
 *
 * Standing them down - unticking "متاح للتوصيل" - is almost always what is
 * meant: it takes them out of the dispatch list an employee picks from while
 * leaving them readable beside the deliveries they already carried. The API
 * soft-deletes for the same reason.
 */
export async function deleteCourier(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد المندوب.', message: null };

  try {
    await actionFetch<null>(`/couriers/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/couriers');
  redirect('/couriers');
}

/* --------------------------------- reading --------------------------------- */

/** Everything except `branchId`, which only creation accepts. */
function readFields(formData: FormData): Record<string, unknown> {
  const provider = formText(formData, 'provider');
  const plateNumber = formText(formData, 'plateNumber');

  return {
    name: formText(formData, 'name'),
    phone: formText(formData, 'phone'),
    // The schema's own default. An in-house driver is the common case, and an
    // empty box means that rather than an unnamed third party.
    provider: provider.length === 0 ? 'in_house' : provider,
    vehicleType: formText(formData, 'vehicleType'),
    plateNumber: plateNumber.length === 0 ? null : plateNumber,
    isActive: formData.get('isActive') !== null,
  };
}

function refresh(id: string): void {
  revalidatePath('/couriers');
  revalidatePath(`/couriers/${id}`);
  // Every order detail page offers this roster when assigning a delivery, so the
  // whole dynamic segment is stale, not one order's page.
  revalidatePath('/orders/[id]', 'page');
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
