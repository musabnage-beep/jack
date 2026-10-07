'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import {
  FormFeedback,
  SelectField,
  SubmitButton,
  TextField,
  emptyActionState,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import type { CategoryNode } from '@jack/contracts';

/**
 * One category, creating or editing.
 *
 * The parent list is flattened from the tree and excludes the category being
 * edited along with everything beneath it: the API refuses a move that would
 * make a category its own descendant, and offering the option would be an
 * invitation to be refused.
 */
export function CategoryForm({
  action,
  parents,
  category,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  parents: readonly { id: string; label: string }[];
  category?: CategoryNode;
  submitLabel: string;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  return (
    <form action={submit} className="space-y-lg p-xl">
      {category !== undefined && <input type="hidden" name="id" value={category.id} />}

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="nameAr"
          label="الاسم (عربي)"
          defaultValue={category?.name.ar ?? ''}
          required
          error={error('nameAr')}
        />
        <TextField
          id="nameEn"
          label="الاسم (إنجليزي)"
          dir="ltr"
          defaultValue={category?.name.en ?? ''}
          hint="اختياري."
          error={error('nameEn')}
        />
        <TextField
          id="slug"
          label="المعرّف"
          dir="ltr"
          placeholder="fresh-produce"
          defaultValue={category?.slug ?? ''}
          required
          hint="يظهر في الروابط. حروف إنجليزية صغيرة وشرطات."
          error={error('slug')}
        />
        <SelectField
          id="parentId"
          label="التصنيف الأعلى"
          defaultValue={category?.parentId ?? ''}
          error={error('parentId')}
        >
          <option value="">تصنيف رئيسي</option>
          {parents.map((parent) => (
            <option key={parent.id} value={parent.id}>
              {parent.label}
            </option>
          ))}
        </SelectField>
        <TextField
          id="sortOrder"
          label="ترتيب العرض"
          type="number"
          min={0}
          dir="ltr"
          defaultValue={category?.sortOrder ?? 0}
          hint="الأصغر يظهر أولاً."
          error={error('sortOrder')}
        />
        <TextField
          id="iconName"
          label="اسم الأيقونة"
          dir="ltr"
          defaultValue={category?.iconName ?? ''}
          hint="اختياري."
          error={error('iconName')}
        />
        <TextField
          id="imageUrl"
          label="رابط الصورة"
          type="url"
          dir="ltr"
          defaultValue={category?.imageUrl ?? ''}
          hint="اختياري."
          error={error('imageUrl')}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-lg">
        <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={category?.isActive ?? true}
            className="h-5 w-5 rounded border-border text-primary"
          />
          ظاهر للعملاء
        </label>

        <SubmitButton label={submitLabel} />
      </div>
    </form>
  );
}
