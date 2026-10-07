'use server';

import { createSignInAction } from '@jack/web-kit/server';
import { writeSession } from '@/lib/session';
import type { LoginState } from '@jack/web-kit';

/**
 * An admin is admitted alongside branch staff so a manager can work a branch.
 *
 * This list must stay identical to the one in `@/lib/session`: the session layer
 * turns away a role on every render, and this turns it away at the door. A role
 * admitted by only one of the two would either be let in and then immediately
 * bounced, or refused a sign-in it could otherwise hold.
 *
 * The wrapper exists because a `'use server'` module may export nothing but
 * async functions, so the configured action cannot be exported directly.
 */
const action = createSignInAction({
  writeSession,
  allowedRoles: ['employee', 'branch_manager', 'admin'],
  forbiddenMessage: 'هذا الحساب لا يملك صلاحية الدخول إلى لوحة الموظف.',
});

export async function signIn(previous: LoginState, formData: FormData): Promise<LoginState> {
  return action(previous, formData);
}
