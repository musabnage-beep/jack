'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, emptyActionState } from '@jack/web-kit';
import { deleteBranch } from '@/app/(dashboard)/branches/actions';

/**
 * Removing a branch from the roster.
 *
 * The API soft-deletes: past orders still name this branch, so the row survives
 * and only stops being listed. Deactivating is almost always the right action
 * instead, which is why that switch sits in the form above and this one asks
 * before it fires.
 */
export function BranchRetire({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(deleteBranch, emptyActionState);

  return (
    <div className="space-y-sm p-xl">
      <form
        action={submit}
        onSubmit={(event) => {
          if (!confirm('سيُحذف هذا الفرع من القوائم. هل أنت متأكد؟')) event.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" className="text-error">
          حذف الفرع
        </Button>
      </form>

      <FormFeedback state={state} />
    </div>
  );
}
