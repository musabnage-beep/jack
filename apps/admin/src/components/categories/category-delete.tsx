'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, emptyActionState } from '@jack/web-kit';
import { deleteCategory } from '@/app/(dashboard)/categories/actions';

/**
 * The API refuses while the category still holds products or children, so this
 * button is safe to offer unguarded by any count read here - a count fetched at
 * render time could be wrong by the time the click lands.
 */
export function CategoryDelete({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(deleteCategory, emptyActionState);

  return (
    <div className="space-y-sm p-xl">
      <form
        action={submit}
        onSubmit={(event) => {
          if (!confirm('سيُحذف هذا التصنيف. هل أنت متأكد؟')) event.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" className="text-error">
          حذف التصنيف
        </Button>
      </form>

      <FormFeedback state={state} />
    </div>
  );
}
