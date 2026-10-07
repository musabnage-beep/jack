'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, emptyActionState } from '@jack/web-kit';
import { deleteCoupon } from '@/app/(dashboard)/coupons/actions';

/**
 * Withdrawing a coupon outright.
 *
 * Unticking "مفعّل" above is almost always the better move: it stops the code
 * working while leaving it readable next to the orders it discounted. This is
 * here for the coupon that was created by mistake and never used, so the wording
 * points at the alternative before it asks.
 */
export function CouponDelete({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(deleteCoupon, emptyActionState);

  return (
    <div className="space-y-sm p-xl">
      <p className="text-sm text-text-secondary">
        لإيقاف الكوبون دون حذفه، أزل علامة &laquo;مفعّل&raquo; واحفظ. الحذف يخفيه من القوائم
        نهائياً.
      </p>

      <form
        action={submit}
        onSubmit={(event) => {
          if (!confirm('سيُحذف هذا الكوبون. هل أنت متأكد؟')) event.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="ghost" className="text-error">
          حذف الكوبون
        </Button>
      </form>

      <FormFeedback state={state} />
    </div>
  );
}
