'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';

import { Button } from './button';
import { ErrorNotice } from './states';
import { TextField } from './field';
import { emptyLoginState } from '../lib/action-state';
import type { LoginState } from '../lib/action-state';

/**
 * The sign-in form, shared by both dashboards.
 *
 * The password never touches component state and is never stored anywhere; the
 * form posts it straight to a server action, which is why this file has no
 * `useState` for it and no `localStorage` in sight. The action arrives as a prop
 * so the kit stays free of any one app's session cookie.
 */
export function LoginForm({
  action,
  next,
}: {
  action: (previous: LoginState, formData: FormData) => Promise<LoginState>;
  next: string;
}): ReactNode {
  const [state, formAction] = useActionState(action, emptyLoginState);

  return (
    <form action={formAction} className="space-y-lg" noValidate>
      <input type="hidden" name="next" value={next} />

      {state.message !== null && <ErrorNotice message={state.message} />}

      <TextField
        id="email"
        label="البريد الإلكتروني"
        type="email"
        autoComplete="username"
        dir="ltr"
        required
        error={state.fieldErrors.email}
      />

      <TextField
        id="password"
        label="كلمة المرور"
        type="password"
        autoComplete="current-password"
        dir="ltr"
        required
        error={state.fieldErrors.password}
      />

      <SignInButton />
    </form>
  );
}

/**
 * Split into its own component because `useFormStatus` only reports the status
 * of a form it is rendered inside, not one it is rendered alongside.
 */
function SignInButton(): ReactNode {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" block disabled={pending}>
      {pending ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
    </Button>
  );
}
