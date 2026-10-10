'use client';

import { useActionState, useState } from 'react';
import type { ReactNode } from 'react';

import { Button, FormFeedback, SubmitButton, TextField } from '@jack/web-kit';
import { emptyActionState } from '@jack/web-kit';
import { voidCollection } from '@/app/(dashboard)/finance/actions';

/**
 * Writing off one order's cash.
 *
 * Folded behind a link rather than shown open, and this is not decoration. A
 * reason box standing ready beside every outstanding row invites somebody
 * clearing a long list to type "x" into it; one that has to be opened on
 * purpose is a decision taken about one order.
 *
 * The reason has no placeholder text to copy and no default. The API requires
 * three characters, which stops an empty string and nothing more - what makes
 * the field worth anything is that a human wrote in it, and nothing here can
 * enforce that.
 */
export function VoidCollectionForm({
  collectionId,
  orderNumber,
}: {
  collectionId: string;
  orderNumber: string;
}): ReactNode {
  const [state, formAction] = useActionState(voidCollection, emptyActionState);
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setOpen(true);
        }}
      >
        إلغاء التحصيل
      </Button>
    );
  }

  return (
    <form action={formAction} className="w-full space-y-sm">
      <input type="hidden" name="collectionId" value={collectionId} />

      <FormFeedback state={state} />

      <TextField
        id={`void-reason-${collectionId}`}
        name="reason"
        label={`سبب إلغاء تحصيل الطلب ${orderNumber}`}
        maxLength={300}
        minLength={3}
        required
        defaultValue=""
        error={state.fieldErrors?.['reason']}
        hint="يُقرأ لاحقاً بدل المبلغ الناقص. اكتب ما حدث فعلاً: رُدّ نقداً، أُلغي الطلب، إلخ."
      />

      <div className="flex flex-wrap gap-sm">
        <SubmitButton label="تأكيد الإلغاء" />
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setOpen(false);
          }}
        >
          تراجع
        </Button>
      </div>
    </form>
  );
}
