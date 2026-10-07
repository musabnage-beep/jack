'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';
import type { ProductDetail } from '@jack/contracts';

import { FormFeedback, SubmitButton } from '@jack/web-kit';
import { TextField } from '@jack/web-kit';
import { emptyActionState } from '@jack/web-kit';
import { saveBranchListing } from '@/app/(dashboard)/products/actions';

/**
 * What a branch owns about a product it stocks.
 *
 * Price is written in riyals, the way it is on the shelf label; the action
 * converts to halalas and the API never sees a decimal. Leaving it blank means
 * the branch follows the catalogue price, which is a real and useful answer -
 * it is not the same as a price of zero, so the field is left empty rather than
 * pre-filled with the inherited number.
 *
 * Stock is absent on purpose. It moves only through the ledger below, so there
 * is no second, unaudited way to change a balance.
 */
export function BranchListingForm({ product }: { product: ProductDetail }): ReactNode {
  const [state, formAction] = useActionState(saveBranchListing, emptyActionState);
  const override = product.branchPrice ?? null;

  return (
    <form action={formAction} className="space-y-lg p-xl">
      <input type="hidden" name="productId" value={product.id} />

      <FormFeedback state={state} />

      <TextField
        id="price"
        label="سعر الفرع (ريال)"
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        defaultValue={override === null ? '' : (override / 100).toFixed(2)}
        hint={`اتركه فارغاً لاعتماد سعر الكتالوج (${(product.basePrice / 100).toFixed(2)} ريال).`}
      />

      <TextField
        id="lowStockThreshold"
        label="حد التنبيه للمخزون"
        type="number"
        min={0}
        step={1}
        required
        inputMode="numeric"
        defaultValue={product.lowStockThreshold ?? 5}
        hint="عند هذا الرصيد أو أقل يظهر الصنف في قائمة النواقص."
      />

      <label className="flex min-h-[48px] items-center gap-sm text-sm font-medium text-text-primary">
        <input
          type="checkbox"
          name="isAvailable"
          defaultChecked={product.isAvailable ?? false}
          className="size-[20px] rounded-sm border-border text-primary"
        />
        متاح للبيع في هذا الفرع
      </label>

      <SubmitButton label="حفظ" />
    </form>
  );
}
