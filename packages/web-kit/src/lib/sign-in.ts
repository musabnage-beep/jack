import 'server-only';

import { redirect } from 'next/navigation';
import { staffLoginSchema } from '@jack/contracts';
import type { UserRole } from '@jack/contracts';

import { ApiError } from './api-error';
import { staffLogin } from './api';
import type { LoginState } from './action-state';
import type { Session } from './session-cookie';

/**
 * Signing a member of staff in, shared by both dashboards.
 *
 * Two things here are security decisions rather than presentation, which is why
 * neither app is trusted to re-implement them: the `next` destination is proved
 * to be a path on this site before it is followed, and the returned role is
 * checked against the roles this dashboard admits. A login form that redirects
 * wherever a query string tells it to is an open redirect, and a convincing one,
 * because the user really did just sign in.
 *
 * This is a factory rather than an action because a `'use server'` module may
 * export nothing but async functions; each app wraps the returned function in
 * its own action file.
 */
export type SignInConfig = {
  writeSession: (session: Session) => Promise<void>;
  allowedRoles: readonly UserRole[];
  /** Shown for correct credentials belonging to an account this dashboard is not for. */
  forbiddenMessage: string;
};

export function createSignInAction(
  config: SignInConfig,
): (previous: LoginState, formData: FormData) => Promise<LoginState> {
  const { writeSession, allowedRoles, forbiddenMessage } = config;

  return async function signIn(_previous: LoginState, formData: FormData): Promise<LoginState> {
    const parsed = staffLoginSchema.safeParse({
      email: formData.get('email'),
      password: formData.get('password'),
    });

    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      return {
        message: null,
        fieldErrors: {
          ...(flattened.email?.[0] === undefined ? {} : { email: flattened.email[0] }),
          ...(flattened.password?.[0] === undefined ? {} : { password: flattened.password[0] }),
        },
      };
    }

    try {
      const { session, user } = await staffLogin(parsed.data.email, parsed.data.password);

      if (!allowedRoles.includes(user.role)) {
        // Correct credentials for the wrong building. Say so plainly rather than
        // letting them in and failing on every panel afterwards.
        return { message: forbiddenMessage, fieldErrors: {} };
      }

      await writeSession(session);
    } catch (error) {
      if (error instanceof ApiError) {
        return { message: error.message, fieldErrors: {} };
      }
      throw error;
    }

    // Outside the try: redirect signals by throwing, and catching it here would
    // turn a successful sign-in into an error message.
    redirect(safeNext(formData.get('next')));
  };
}

function safeNext(value: FormDataEntryValue | null): string {
  if (typeof value !== 'string') return '/';
  // A single leading slash, and not "//host" or "/\host", both of which browsers
  // treat as protocol-relative URLs to somewhere else entirely.
  if (!/^\/(?![/\\])/.test(value)) return '/';
  return value;
}
