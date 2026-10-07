'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, emptyActionState } from '@jack/web-kit';
import { deleteProduct } from '@/app/(dashboard)/products/actions';

/**
 * A soft delete: past orders keep their lines, and the product simply stops
 * being offered anywhere. Taking it off a single branch's shelf is the
 * availability switch above, not this.
 */
export function ProductDelete({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(deleteProduct, emptyActionState);

  return (
    <div className="space-y-sm p-xl">
      <form
        action={submit}
        onSubmit={(event) => {
          if (!confirm('سيُحذف هذا المنتج من الكتالوج كله. هل أنت متأكد؟')) event.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" className="text-error">
          حذف المنتج
        </Button>
      </form>

      <FormFeedback state={state} />
    </div>
  );
}
