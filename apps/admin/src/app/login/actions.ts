'use server';

import { createSignInAction } from '@jack/web-kit/server';
import { writeSession } from '@/lib/session';
import type { LoginState } from '@jack/web-kit';

/**
 * Only an administrator belongs here.
 *
 * The wrapper exists because a `'use server'` module may export nothing but
 * async functions, so the configured action cannot be exported directly.
 */
const action = createSignInAction({
  writeSession,
  allowedRoles: ['admin'],
  forbiddenMessage: 'هذا الحساب لا يملك صلاحية الدخول إلى لوحة الإدارة.',
});

export async function signIn(previous: LoginState, formData: FormData): Promise<LoginState> {
  return action(previous, formData);
}
