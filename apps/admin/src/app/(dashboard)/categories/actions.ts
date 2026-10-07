'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createCategorySchema, updateCategorySchema, type CategoryNode } from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * The category tree.
 *
 * Three rules belong to the API and are only reported here: a slug is unique
 * across the store, a category may not become a descendant of itself, and one
 * still holding products or children is not deleted. None is pre-checked in this
 * process, because a check made here would be stale by the time it was acted on.
 *
 * Those refusals all arrive under the generic `VALIDATION_FAILED` and
 * `CONCURRENT_MODIFICATION` codes with a specific sentence attached, so the
 * sentence is what is shown - keying a translation off a code that three
 * different refusals share would put the wrong message on two of them.
 */
export async function createCategory(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = createCategorySchema.safeParse({
    ...readFields(formData),
    slug: formText(formData, 'slug'),
  });
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<CategoryNode>('/categories', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/categories');
  return { error: null, message: 'تم إنشاء التصنيف.' };
}

export async function updateCategory(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد التصنيف.', message: null };

  const slug = formText(formData, 'slug');
  const parsed = updateCategorySchema.safeParse({ ...readFields(formData), slug });
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<CategoryNode>(`/categories/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/categories');
  revalidatePath(`/categories/${id}`);
  return { error: null, message: 'تم حفظ التصنيف.' };
}

export async function deleteCategory(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد التصنيف.', message: null };

  try {
    await actionFetch<null>(`/categories/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/categories');
  redirect('/categories');
}

/* --------------------------------- reading --------------------------------- */

function readFields(formData: FormData): Record<string, unknown> {
  const nameEn = formText(formData, 'nameEn');
  const parentId = formText(formData, 'parentId');
  const iconName = formText(formData, 'iconName');
  const imageUrl = formText(formData, 'imageUrl');

  return {
    name: { ar: formText(formData, 'nameAr'), en: nameEn.length === 0 ? null : nameEn },
    // Empty means top level, which is a real placement rather than a missing one.
    parentId: parentId.length === 0 ? null : parentId,
    iconName: iconName.length === 0 ? null : iconName,
    imageUrl: imageUrl.length === 0 ? null : imageUrl,
    sortOrder: Number(formText(formData, 'sortOrder') || '0'),
    isActive: formData.get('isActive') !== null,
  };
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
    const [head, second] = issue.path;
    if (typeof head !== 'string') continue;

    // `name.ar` -> `nameAr`, matching the input that produced it.
    const field =
      typeof second === 'string'
        ? `${head}${second.charAt(0).toUpperCase()}${second.slice(1)}`
        : head;
    if (fieldErrors[field] === undefined) fieldErrors[field] = issue.message;
  }

  return {
    error: error.issues[0]?.message ?? 'راجع الحقول المميّزة بالأحمر.',
    message: null,
    fieldErrors,
  };
}
