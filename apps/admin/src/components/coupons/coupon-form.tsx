'use client';

import { useActionState, useState } from 'react';
import type { ReactNode } from 'react';

import {
  FormFeedback,
  SelectField,
  SubmitButton,
  TextField,
  DISCOUNT_TYPE_LABELS,
  emptyActionState,
  isoToRiyadhInput,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import type { BranchSummary, CouponDto, DiscountType } from '@jack/contracts';

/**
 * One coupon, creating or editing.
 *
 * The code and the discount type are locked once the coupon exists. Customers
 * may have been told what the code is worth, and a coupon that quietly changes
 * meaning is a bait and switch; the API's update schema has no field for either,
 * so the boxes are shown disabled rather than hidden - an admin still needs to
 * read what they say.
 *
 * The discount box changes meaning with the type, so it changes label as you
 * switch: a percentage, or an amount in riyals. The cap disappears entirely for
 * a fixed discount, where it would be a ceiling on a number that is already one.
 *
 * Times are Riyadh times. The `datetime-local` control carries no zone, so what
 * is typed here is what the store's clock will read, and the action converts it
 * once on the way out.
 */
export function CouponForm({
  action,
  branches,
  coupon,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  branches: readonly BranchSummary[];
  coupon?: CouponDto;
  submitLabel: string;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const editing = coupon !== undefined;
  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  const [discountType, setDiscountType] = useState<DiscountType>(coupon?.discountType ?? 'fixed');
  const percentage = discountType === 'percentage';

  return (
    <form action={submit} className="space-y-lg p-xl">
      {editing && <input type="hidden" name="id" value={coupon.id} />}

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="code"
          label="الرمز"
          dir="ltr"
          placeholder="SAVE10"
          defaultValue={coupon?.code ?? ''}
          required={!editing}
          disabled={editing}
          minLength={3}
          maxLength={32}
          autoComplete="off"
          hint={
            editing
              ? 'لا يمكن تغيير الرمز بعد إصداره. أوقف الكوبون وأصدر غيره.'
              : 'حروف إنجليزية كبيرة وأرقام وشرطات. يُكتب كما سيكتبه العميل.'
          }
          error={error('code')}
        />

        <SelectField
          id="discountType"
          label="نوع الخصم"
          value={discountType}
          disabled={editing}
          onChange={(event) => {
            setDiscountType(event.target.value === 'percentage' ? 'percentage' : 'fixed');
          }}
          hint={editing ? 'لا يمكن تغيير نوع الخصم بعد إصداره.' : undefined}
          error={error('discountType')}
        >
          <option value="fixed">{DISCOUNT_TYPE_LABELS.fixed}</option>
          <option value="percentage">{DISCOUNT_TYPE_LABELS.percentage}</option>
        </SelectField>

        {/*
          A disabled select submits nothing, and the action needs the type to
          know whether the discount box holds a percentage or riyals.
        */}
        {editing && <input type="hidden" name="discountType" value={discountType} />}

        <TextField
          id="discountValue"
          label={percentage ? 'نسبة الخصم (%)' : 'قيمة الخصم (ر.س)'}
          type="number"
          dir="ltr"
          min={0.01}
          {...(percentage ? { max: 100 } : {})}
          step="0.01"
          defaultValue={displayValue(coupon)}
          required
          hint={percentage ? 'من ٠٫٠١ إلى ١٠٠٪.' : 'المبلغ الذي يُحسم من الإجمالي.'}
          error={error('discountValue')}
        />

        {percentage && (
          <TextField
            id="maxDiscountAmount"
            label="أقصى خصم (ر.س)"
            type="number"
            dir="ltr"
            min={0}
            step="0.01"
            defaultValue={riyals(coupon?.maxDiscountAmount ?? null)}
            hint="اتركه فارغاً لخصم بلا سقف."
            error={error('maxDiscountAmount')}
          />
        )}

        <TextField
          id="minOrderAmount"
          label="أقل قيمة طلب (ر.س)"
          type="number"
          dir="ltr"
          min={0}
          step="0.01"
          defaultValue={riyals(coupon?.minOrderAmount ?? 0)}
          hint="اتركه صفراً ليصلح لأي سلة."
          error={error('minOrderAmount')}
        />

        <TextField
          id="startsAt"
          label="يبدأ في"
          type="datetime-local"
          dir="ltr"
          defaultValue={coupon === undefined ? '' : isoToRiyadhInput(coupon.startsAt)}
          required
          hint="بتوقيت الرياض."
          error={error('startsAt')}
        />

        <TextField
          id="endsAt"
          label="ينتهي في"
          type="datetime-local"
          dir="ltr"
          defaultValue={coupon === undefined ? '' : isoToRiyadhInput(coupon.endsAt)}
          required
          hint="بتوقيت الرياض. يجب أن يكون بعد تاريخ البدء."
          error={error('endsAt')}
        />

        <TextField
          id="usageLimit"
          label="حد الاستخدام الكلي"
          type="number"
          dir="ltr"
          min={1}
          step={1}
          defaultValue={coupon?.usageLimit ?? ''}
          hint="اتركه فارغاً لاستخدام غير محدود."
          error={error('usageLimit')}
        />

        <TextField
          id="perUserLimit"
          label="حد الاستخدام لكل عميل"
          type="number"
          dir="ltr"
          min={1}
          step={1}
          defaultValue={coupon?.perUserLimit ?? 1}
          required
          error={error('perUserLimit')}
        />
      </div>

      <fieldset className="space-y-sm">
        <legend className="text-sm font-medium text-text-primary">الفروع</legend>
        <p className="text-xs text-text-secondary">بدون تحديد أي فرع، يصلح الكوبون في كل الفروع.</p>

        <div className="grid gap-sm sm:grid-cols-2">
          {branches.map((branch) => (
            <label key={branch.id} className="flex items-center gap-sm text-sm text-text-primary">
              <input
                type="checkbox"
                name="branchIds"
                value={branch.id}
                defaultChecked={coupon?.branchIds.includes(branch.id) ?? false}
                className="h-5 w-5 rounded border-border text-primary"
              />
              {branch.name.ar}
              {branch.isActive ? '' : ' (متوقف)'}
            </label>
          ))}
        </div>

        {state.fieldErrors?.branchIds !== undefined && (
          <p className="text-xs font-medium text-error">{state.fieldErrors.branchIds}</p>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-lg">
        <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={coupon?.isActive ?? true}
            className="h-5 w-5 rounded border-border text-primary"
          />
          مفعّل
        </label>

        <SubmitButton label={submitLabel} />
      </div>
    </form>
  );
}

/** Halalas back into the riyals the box asks for. Display only - never a total. */
function riyals(halalas: number | null): string {
  return halalas === null ? '' : (halalas / 100).toFixed(2);
}

/**
 * The stored value read back in the unit the box is labelled with: basis points
 * become a percentage, halalas become riyals.
 */
function displayValue(coupon: CouponDto | undefined): string {
  if (coupon === undefined) return '';
  return coupon.discountType === 'percentage'
    ? String(coupon.discountValue / 100)
    : riyals(coupon.discountValue);
}
