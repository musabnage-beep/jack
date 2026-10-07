'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  MoneyError,
  createProductSchema,
  sarToHalalas,
  setBranchProductSchema,
  updateProductSchema,
  type ProductDetail,
} from '@jack/contracts';
import type { ZodError } from 'zod';

import { ApiError, formText } from '@jack/web-kit';
import { actionFetch } from '@/lib/session';
import type { ActionState } from '@jack/web-kit';

/**
 * The catalogue, and a product's place on one branch's shelf.
 *
 * These are two different things and are kept apart on purpose. The catalogue
 * entry - name, category, base price, unit - is store-wide. What a branch
 * charges, and whether it offers the product at all, is a separate row per
 * branch, which is what checkout actually locks and reads.
 *
 * Stock is in neither. A balance only ever moves through the inventory ledger,
 * so there is no field here that could set one; a second, unaudited way to
 * change stock is exactly what that ledger exists to prevent.
 */

export async function createProduct(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const fields = readCatalogFields(formData);
  if ('error' in fields) return fields.error;

  const parsed = createProductSchema.safeParse({
    ...fields.value,
    sku: formText(formData, 'sku'),
  });
  if (!parsed.success) return fromZod(parsed.error);

  let created: ProductDetail;
  try {
    created = await actionFetch<ProductDetail>('/products', { method: 'POST', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/products');
  redirect(`/products/${created.id}`);
}

export async function updateProduct(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد المنتج.', message: null };

  const fields = readCatalogFields(formData);
  if ('error' in fields) return fields.error;

  // `sku` is omitted from the update schema: it is what the barcode scanner and
  // the supplier's paperwork call this item, so it is fixed at creation.
  const parsed = updateProductSchema.safeParse(fields.value);
  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<ProductDetail>(`/products/${id}`, { method: 'PATCH', body: parsed.data });
  } catch (error) {
    return toState(error);
  }

  refreshProduct(id);
  return { error: null, message: 'تم حفظ المنتج.' };
}

/**
 * Putting a product on a branch's shelf, or changing its terms there.
 *
 * Idempotent by design - the API accepts a PUT - so a repeated submission
 * settles on the same row rather than creating a second listing.
 */
export async function setBranchListing(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const price = formText(formData, 'price');

  let parsed;
  try {
    parsed = setBranchProductSchema.safeParse({
      branchId: formText(formData, 'branchId'),
      productId: formText(formData, 'productId'),
      // Empty means "inherit the catalogue price", which is a real choice and
      // reads differently from an override that happens to match it.
      price: price.length === 0 ? null : sarToHalalas(price),
      lowStockThreshold: Number(formText(formData, 'lowStockThreshold') || '0'),
      isAvailable: formData.get('isAvailable') !== null,
    });
  } catch (error) {
    if (error instanceof MoneyError) {
      return { error: 'أدخل السعر بالريال، برقم صحيح.', message: null };
    }
    throw error;
  }

  if (!parsed.success) return fromZod(parsed.error);

  try {
    await actionFetch<ProductDetail>('/products/branch-listing', {
      method: 'PUT',
      body: parsed.data,
    });
  } catch (error) {
    return toState(error);
  }

  refreshProduct(parsed.data.productId);
  return { error: null, message: 'تم حفظ إعدادات الفرع.' };
}

export async function deleteProduct(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = formText(formData, 'id');
  if (id.length === 0) return { error: 'تعذر تحديد المنتج.', message: null };

  try {
    await actionFetch<null>(`/products/${id}`, { method: 'DELETE' });
  } catch (error) {
    return toState(error);
  }

  revalidatePath('/products');
  redirect('/products');
}

/* --------------------------------- reading --------------------------------- */

type Fields = Record<string, unknown>;

/** Everything except `sku`, which only creation accepts. */
function readCatalogFields(formData: FormData): { value: Fields } | { error: ActionState } {
  const nameEn = formText(formData, 'nameEn');
  const descriptionAr = formText(formData, 'descriptionAr');
  const descriptionEn = formText(formData, 'descriptionEn');
  const barcode = formText(formData, 'barcode');
  const compareAtPrice = formText(formData, 'compareAtPrice');

  // One URL per line is what a person can actually paste; the schema wants an array.
  const images = formText(formData, 'images')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  try {
    return {
      value: {
        name: { ar: formText(formData, 'nameAr'), en: nameEn.length === 0 ? null : nameEn },
        ...(descriptionAr.length === 0 && descriptionEn.length === 0
          ? {}
          : {
              description: {
                ar: descriptionAr,
                en: descriptionEn.length === 0 ? null : descriptionEn,
              },
            }),
        slug: formText(formData, 'slug'),
        barcode: barcode.length === 0 ? null : barcode,
        categoryId: formText(formData, 'categoryId'),
        basePrice: sarToHalalas(formText(formData, 'basePrice')),
        // A "was" price only exists when there is something to strike through.
        compareAtPrice: compareAtPrice.length === 0 ? null : sarToHalalas(compareAtPrice),
        unit: formText(formData, 'unit'),
        stepQuantity: Number(formText(formData, 'stepQuantity') || '1'),
        images,
        sortOrder: Number(formText(formData, 'sortOrder') || '0'),
        isActive: formData.get('isActive') !== null,
      },
    };
  } catch (error) {
    if (error instanceof MoneyError) {
      return { error: { error: 'أدخل الأسعار بالريال، بأرقام صحيحة.', message: null } };
    }
    throw error;
  }
}

function refreshProduct(id: string): void {
  revalidatePath('/products');
  revalidatePath(`/products/${id}`);
  // Stock screens quote the same price and availability this just changed.
  revalidatePath('/inventory');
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
