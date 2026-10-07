'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { FormFeedback, SubmitButton, TextField, emptyActionState, money } from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';

/**
 * What one branch does with a product the catalogue already describes.
 *
 * Three things and no more: what this branch charges, when it should start
 * warning that the shelf is emptying, and whether it offers the product at all.
 *
 * There is deliberately no stock box. A balance only moves through the inventory
 * ledger, where every change carries a reason and an actor; a field here would be
 * a second, unaudited way to set one.
 */
export function BranchListingForm({
  action,
  basePrice,
  branchLabel,
  branchId,
  productId,
  branchPrice,
  lowStockThreshold,
  isAvailable,
  stockQuantity,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  basePrice: number;
  branchLabel: string;
  branchId: string;
  productId: string;
  branchPrice: number | null;
  lowStockThreshold: number;
  isAvailable: boolean;
  stockQuantity: number | undefined;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  return (
    <form action={submit} className="space-y-lg p-xl">
      <input type="hidden" name="branchId" value={branchId} />
      <input type="hidden" name="productId" value={productId} />

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="price"
          label="سعر هذا الفرع (ريال)"
          type="number"
          min={0}
          step="0.01"
          dir="ltr"
          // Empty is a real answer, not a missing one: it means this branch
          // follows the catalogue, and it keeps following it when the catalogue
          // price changes.
          defaultValue={branchPrice === null ? '' : riyals(branchPrice)}
          hint={`اتركه فارغاً ليتبع السعر الأساسي (${money(basePrice)}).`}
          error={error('price')}
        />
        <TextField
          id="lowStockThreshold"
          label="حد التنبيه للمخزون"
          type="number"
          min={0}
          dir="ltr"
          defaultValue={lowStockThreshold}
          hint="عند هذا الرصيد أو أقل يظهر المنتج في شاشة النواقص."
          error={error('lowStockThreshold')}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-lg">
        <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="isAvailable"
            defaultChecked={isAvailable}
            className="h-5 w-5 rounded border-border text-primary"
          />
          {branchLabel} يعرض هذا المنتج
        </label>

        <SubmitButton label="حفظ إعدادات الفرع" />
      </div>

      {stockQuantity !== undefined && (
        <p className="text-xs text-text-tertiary">
          الرصيد الحالي {stockQuantity}. يُعدَّل من شاشة المخزون، حيث يُسجَّل سبب كل حركة.
        </p>
      )}
    </form>
  );
}

/** Halalas back into a number an input accepts. Display only. */
function riyals(halalas: number): string {
  return (halalas / 100).toFixed(2);
}
