'use client';

import { useActionState, useState } from 'react';
import type { ReactNode } from 'react';
import type { InventoryMovementReason } from '@jack/contracts';

import {
  FormFeedback,
  MANUAL_MOVEMENT_REASONS,
  MOVEMENT_REASON_LABELS,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
  emptyActionState,
} from '@jack/web-kit';
import { adjustStock } from '@/app/(dashboard)/inventory/actions';

/**
 * Moving stock, with the reason attached.
 *
 * The reason is chosen first because it changes what the number means: for a
 * stock take the field is the count on the shelf, for everything else it is how
 * many came in or went out. Saying so on screen is what stops someone typing a
 * count into a field that will be added to the balance.
 *
 * Only the reasons a person may choose are offered; `order_placed` and
 * `order_cancelled` are written by the system and are not anyone's to pick.
 */
export function AdjustStockForm({
  branchId,
  branchLabel,
  productId,
  currentQuantity,
}: {
  branchId: string;
  branchLabel: string;
  productId: string;
  currentQuantity: number;
}): ReactNode {
  const [state, submit] = useActionState(adjustStock, emptyActionState);
  const [reason, setReason] = useState<InventoryMovementReason>('restock');

  const isStockTake = reason === 'stock_take';

  return (
    <form action={submit} className="space-y-lg p-xl">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="branchId" value={branchId} />

      <FormFeedback state={state} />

      <SelectField
        id="reason"
        label="السبب"
        value={reason}
        onChange={(event) => {
          setReason(event.target.value as InventoryMovementReason);
        }}
      >
        {MANUAL_MOVEMENT_REASONS.map((value) => (
          <option key={value} value={value}>
            {MOVEMENT_REASON_LABELS[value]}
          </option>
        ))}
      </SelectField>

      {!isStockTake && (
        <SelectField id="direction" label="الاتجاه" defaultValue="in">
          <option value="in">إضافة إلى المخزون</option>
          <option value="out">خصم من المخزون</option>
        </SelectField>
      )}

      <TextField
        id="amount"
        label={isStockTake ? 'الكمية الفعلية على الرف' : 'الكمية'}
        type="number"
        min={0}
        step={1}
        required
        inputMode="numeric"
        defaultValue=""
        hint={
          isStockTake
            ? `الرصيد المسجّل حالياً في ${branchLabel} هو ${currentQuantity}. سيُستبدل بما تُدخله.`
            : 'عدد الوحدات التي دخلت أو خرجت، لا الرصيد الجديد.'
        }
      />

      <TextAreaField
        id="note"
        label="ملاحظة (اختياري)"
        rows={2}
        maxLength={300}
        hint="تُحفظ في سجل الحركات ويقرأها من يراجع الجرد لاحقاً."
      />

      <SubmitButton label="تسجيل الحركة" />
    </form>
  );
}
