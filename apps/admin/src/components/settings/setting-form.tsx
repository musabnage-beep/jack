'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import {
  Badge,
  FormFeedback,
  SubmitButton,
  TextAreaField,
  TextField,
  emptyActionState,
} from '@jack/web-kit';
import { settingHint, settingKind, settingLabel, settingText } from '@/lib/settings';
import type { ActionState } from '@jack/web-kit';
import type { SettingRecord } from '@/lib/queries';

/**
 * One setting, one form, one save button.
 *
 * Not a single form over the whole list: these values are unrelated to each
 * other, the API updates one key per request, and a batched save that failed on
 * the fourth row would leave an admin guessing which three had gone through.
 * Saving one row at a time makes the outcome of every click unambiguous.
 *
 * Which control is drawn follows the type of the stored value, so the box can
 * only ever return a value of the shape the code that reads it expects.
 */
export function SettingForm({
  action,
  record,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  record: SettingRecord;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);

  const kind = settingKind(record.value);
  const label = settingLabel(record.key);
  const hint = settingHint(record);
  const error = state.fieldErrors?.['value'];
  const id = `setting-${record.key}`;

  return (
    <form action={submit} className="space-y-md px-xl py-lg">
      <input type="hidden" name="key" value={record.key} />

      <div className="flex flex-wrap items-center gap-sm">
        <h3 className="text-sm font-semibold text-text-primary">{label}</h3>
        {record.isPublic ? <Badge tone="info">عام</Badge> : <Badge tone="neutral">داخلي</Badge>}
        <code className="text-xs text-text-tertiary" dir="ltr">
          {record.key}
        </code>
      </div>

      {record.description !== null && (
        <p className="text-xs text-text-secondary">{record.description}</p>
      )}

      <FormFeedback state={state} />

      {kind === 'boolean' ? (
        <div className="space-y-xs">
          <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
            <input
              type="checkbox"
              name="value"
              defaultChecked={record.value === true}
              className="h-5 w-5 rounded border-border text-primary"
            />
            مفعّل
          </label>
          {error !== undefined && <p className="text-xs font-medium text-error">{error}</p>}
        </div>
      ) : kind === 'number' ? (
        <TextField
          id={id}
          name="value"
          label="القيمة"
          type="number"
          step={1}
          dir="ltr"
          defaultValue={settingText(record.value)}
          required
          {...(hint === null ? {} : { hint })}
          error={error}
        />
      ) : kind === 'text' ? (
        <TextField
          id={id}
          name="value"
          label="القيمة"
          dir="ltr"
          defaultValue={settingText(record.value)}
          required
          {...(hint === null ? {} : { hint })}
          error={error}
        />
      ) : (
        <TextAreaField
          id={id}
          name="value"
          label="القيمة"
          dir="ltr"
          rows={kind === 'json' ? 6 : 4}
          defaultValue={settingText(record.value)}
          required
          {...(hint === null ? {} : { hint })}
          error={error}
        />
      )}

      <SubmitButton label="حفظ" />
    </form>
  );
}
