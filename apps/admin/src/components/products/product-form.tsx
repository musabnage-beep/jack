'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import {
  FormFeedback,
  PRODUCT_UNIT_LABELS,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
  emptyActionState,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import { PRODUCT_UNITS, type ProductDetail } from '@jack/contracts';

/**
 * The catalogue entry: what this product is, everywhere in the store.
 *
 * Price here is the base price, not what any particular branch charges. A
 * branch may override it, and the shelf panel is where that happens - keeping
 * them apart is what stops an admin from changing one branch's price by editing
 * the catalogue.
 */
export function ProductForm({
  action,
  categories,
  product,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  categories: readonly { id: string; label: string }[];
  product?: ProductDetail;
  submitLabel: string;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const error = (field: string): string | undefined => state.fieldErrors?.[field];
  const editing = product !== undefined;

  return (
    <form action={submit} className="space-y-lg p-xl">
      {editing && <input type="hidden" name="id" value={product.id} />}

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="nameAr"
          label="الاسم (عربي)"
          defaultValue={product?.name.ar ?? ''}
          required
          error={error('nameAr')}
        />
        <TextField
          id="nameEn"
          label="الاسم (إنجليزي)"
          dir="ltr"
          defaultValue={product?.name.en ?? ''}
          hint="اختياري."
          error={error('nameEn')}
        />
        <TextField
          id="slug"
          label="المعرّف"
          dir="ltr"
          placeholder="fresh-tomatoes"
          defaultValue={product?.slug ?? ''}
          required
          hint="يظهر في الروابط. حروف إنجليزية صغيرة وشرطات."
          error={error('slug')}
        />
        {editing ? (
          <TextField
            id="skuDisplay"
            label="رقم الصنف (SKU)"
            dir="ltr"
            defaultValue={product.sku}
            disabled
            hint="لا يمكن تغييره بعد الإنشاء."
          />
        ) : (
          <TextField
            id="sku"
            label="رقم الصنف (SKU)"
            dir="ltr"
            required
            minLength={2}
            maxLength={64}
            hint="ثابت بعد الإنشاء، لأنه ما تعرفه به فواتير المورّد."
            error={error('sku')}
          />
        )}
        <TextField
          id="barcode"
          label="الباركود"
          dir="ltr"
          defaultValue={product?.barcode ?? ''}
          hint="اختياري."
          error={error('barcode')}
        />
        <SelectField
          id="categoryId"
          label="التصنيف"
          defaultValue={product?.categoryId ?? ''}
          required
          error={error('categoryId')}
        >
          <option value="">اختر تصنيفاً</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </SelectField>
      </div>

      <div className="grid gap-lg sm:grid-cols-2">
        <TextAreaField
          id="descriptionAr"
          label="الوصف (عربي)"
          rows={3}
          defaultValue={product?.description?.ar ?? ''}
          hint="اختياري."
          error={error('descriptionAr')}
        />
        <TextAreaField
          id="descriptionEn"
          label="الوصف (إنجليزي)"
          dir="ltr"
          rows={3}
          defaultValue={product?.description?.en ?? ''}
          hint="اختياري."
          error={error('descriptionEn')}
        />
      </div>

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="basePrice"
          label="السعر الأساسي (ريال)"
          type="number"
          min={0}
          step="0.01"
          dir="ltr"
          defaultValue={riyals(product?.basePrice ?? 0)}
          required
          hint="السعر الافتراضي في كل الفروع، ما لم يضع الفرع سعره الخاص."
          error={error('basePrice')}
        />
        <TextField
          id="compareAtPrice"
          label="السعر قبل الخصم (ريال)"
          type="number"
          min={0}
          step="0.01"
          dir="ltr"
          defaultValue={product?.compareAtPrice == null ? '' : riyals(product.compareAtPrice)}
          hint="يظهر مشطوباً. اتركه فارغاً إن لم يكن هناك عرض."
          error={error('compareAtPrice')}
        />
        <SelectField
          id="unit"
          label="وحدة البيع"
          defaultValue={product?.unit ?? 'piece'}
          error={error('unit')}
        >
          {PRODUCT_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {PRODUCT_UNIT_LABELS[unit]}
            </option>
          ))}
        </SelectField>
        <TextField
          id="stepQuantity"
          label="خطوة الشراء"
          type="number"
          min={1}
          dir="ltr"
          defaultValue={product?.stepQuantity ?? 1}
          hint="أقل كمية يزيد بها العميل الطلب، بالوحدة الصغرى."
          error={error('stepQuantity')}
        />
        <TextField
          id="sortOrder"
          label="ترتيب العرض"
          type="number"
          min={0}
          dir="ltr"
          defaultValue={product?.sortOrder ?? 0}
          hint="الأصغر يظهر أولاً داخل التصنيف."
          error={error('sortOrder')}
        />
      </div>

      <TextAreaField
        id="images"
        label="روابط الصور"
        dir="ltr"
        rows={3}
        defaultValue={(product?.images ?? []).join('\n')}
        hint="رابط واحد في كل سطر، بحد أقصى ٨ صور. الأولى هي الصورة الرئيسية."
        error={error('images')}
      />

      <div className="flex flex-wrap items-center justify-between gap-lg">
        <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={product?.isActive ?? true}
            className="h-5 w-5 rounded border-border text-primary"
          />
          المنتج مفعّل في الكتالوج
        </label>

        <SubmitButton label={submitLabel} />
      </div>
    </form>
  );
}

/** Halalas back into a number an input accepts. Display only. */
function riyals(halalas: number): string {
  return (halalas / 100).toFixed(2);
}
