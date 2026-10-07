'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, SubmitButton, emptyActionState } from '@jack/web-kit';
import { deleteUser, setUserStatus } from '@/app/(dashboard)/users/actions';

/**
 * Suspend, reactivate and delete, on one row.
 *
 * Deleting asks first. It is the only control here a person cannot undo from
 * this screen, and `confirm` is used rather than a modal because a confirmation
 * that depends on JavaScript having loaded is worse than none: the button would
 * otherwise submit straight through while the page was still hydrating.
 */
export function AccountActions({
  id,
  status,
  canDelete = true,
}: {
  id: string;
  status: string;
  canDelete?: boolean;
}): ReactNode {
  const [statusState, statusAction] = useActionState(setUserStatus, emptyActionState);
  const [deleteState, deleteAction] = useActionState(deleteUser, emptyActionState);

  const suspended = status === 'suspended';

  return (
    <div className="space-y-sm">
      <div className="flex flex-wrap gap-sm">
        <form action={statusAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={suspended ? 'active' : 'suspended'} />
          <SubmitButton
            label={suspended ? 'تفعيل' : 'إيقاف'}
            pendingLabel="جارٍ التنفيذ…"
            variant="secondary"
          />
        </form>

        {canDelete && (
          <form
            action={deleteAction}
            onSubmit={(event) => {
              if (!confirm('سيتم حذف هذا الحساب. هل أنت متأكد؟')) event.preventDefault();
            }}
          >
            <input type="hidden" name="id" value={id} />
            <Button type="submit" variant="ghost" className="text-error">
              حذف
            </Button>
          </form>
        )}
      </div>

      <FormFeedback state={statusState} />
      <FormFeedback state={deleteState} />
    </div>
  );
}
