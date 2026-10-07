'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import {
  FormFeedback,
  SelectField,
  SubmitButton,
  TextField,
  VEHICLE_TYPE_LABELS,
  emptyActionState,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import type { CourierDto } from '@jack/contracts';

/**
 * One courier, creating or editing.
 *
 * There is no password box and no email box, because there is no account behind
 * this row. It is a name, a number to ring, and enough detail for whoever is
 * handing over the bags to recognise the right person at the door.
 *
 * The branch travels as a hidden field on creation and not at all on edit: the
 * update schema omits it deliberately, so that reassigning a courier cannot
 * rewrite which branch's deliveries they are recorded against.
 */
export function CourierForm({
  action,
  branchId,
  branchLabel,
  courier,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  branchId: string;
  branchLabel: string;
  courier?: CourierDto;
  submitLabel: string;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const editing = courier !== undefined;
  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  return (
    <form action={submit} className="space-y-lg p-xl">
      {editing ? (
        <input type="hidden" name="id" value={courier.id} />
      ) : (
        <input type="hidden" name="branchId" value={branchId} />
      )}

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="name"
          label="الاسم"
          defaultValue={courier?.name ?? ''}
          required
          minLength={2}
          maxLength={80}
          autoComplete="off"
          error={error('name')}
        />

        <TextField
          id="phone"
          label="رقم الجوال"
          type="tel"
          dir="ltr"
          placeholder="+9665XXXXXXXX"
          defaultValue={courier?.phone ?? ''}
          required
          autoComplete="off"
          hint="الرقم الذي يُتصل به عند التسليم."
          error={error('phone')}
        />

        <TextField
          id="provider"
          label="الجهة"
          defaultValue={courier?.provider ?? 'in_house'}
          maxLength={60}
          hint="مندوب المتجر أو شركة توصيل. اتركه فارغاً لمندوب المتجر."
          error={error('provider')}
        />

        <SelectField
          id="vehicleType"
          label="المركبة"
          defaultValue={courier?.vehicleType ?? 'motorcycle'}
          error={error('vehicleType')}
        >
          {Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>

        <TextField
          id="plateNumber"
          label="رقم اللوحة"
          dir="ltr"
          defaultValue={courier?.plateNumber ?? ''}
          maxLength={20}
          hint="اختياري."
          error={error('plateNumber')}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-lg">
        <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={courier?.isActive ?? true}
            className="h-5 w-5 rounded border-border text-primary"
          />
          متاح للتوصيل
        </label>

        <SubmitButton label={submitLabel} />
      </div>

      <p className="text-xs text-text-tertiary">
        {editing ? `مسجَّل في ${branchLabel}. الفرع ثابت.` : `سيُضاف إلى ${branchLabel}.`}
      </p>
    </form>
  );
}
