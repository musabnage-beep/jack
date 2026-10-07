'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { FormFeedback, SubmitButton, TextField, emptyActionState } from '@jack/web-kit';
import { resetPassword } from '@/app/(dashboard)/users/actions';

/**
 * Setting someone else's password.
 *
 * Its own form, away from the profile fields, because it is not a routine edit:
 * it ends every session the holder currently has. Bundling it with a name
 * correction would sign somebody out of a shift as a side effect.
 */
export function PasswordReset({ id }: { id: string }): ReactNode {
  const [state, submit] = useActionState(resetPassword, emptyActionState);

  return (
    <form action={submit} className="space-y-lg p-xl">
      <FormFeedback state={state} />

      <TextField
        id="newPassword"
        label="كلمة مرور جديدة"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        hint="٨ أحرف على الأقل. ستُنهى جميع جلسات هذا الحساب فوراً."
        error={state.fieldErrors?.newPassword}
      />

      <input type="hidden" name="id" value={id} />

      <SubmitButton label="تعيين كلمة المرور" variant="secondary" />
    </form>
  );
}
