'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, emptyActionState } from '@jack/web-kit';
import { deleteCourier } from '@/app/(dashboard)/couriers/actions';

/**
 * Taking a courier off the roster for good.
 *
 * Unticking "متاح للتوصيل" above is the usual move and does the same job for
 * dispatch: the courier stops appearing when an employee assigns a delivery,
 * but stays readable beside the ones they already carried.
 */
export function CourierDelete({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(deleteCourier, emptyActionState);

  return (
    <div className="space-y-sm p-xl">
      <p className="text-sm text-text-secondary">
        لإيقاف المندوب مؤقتاً، أزل علامة &laquo;متاح للتوصيل&raquo; واحفظ.
      </p>

      <form
        action={submit}
        onSubmit={(event) => {
          if (!confirm('سيُحذف هذا المندوب من القائمة. هل أنت متأكد؟')) event.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" className="text-error">
          حذف المندوب
        </Button>
      </form>

      <FormFeedback state={state} />
    </div>
  );
}
