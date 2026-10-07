import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { AuthUser, UserRole } from '@jack/contracts';

import { ApiError } from './api-error';
import { apiRequest, refreshSession, revokeSession } from './api';
import { decodeSession, encodeSession, isExpiring, sessionCookieOptions } from './session-cookie';
import { isSecureDeployment } from './env';
import type { Session } from './session-cookie';

/**
 * Session access for server components, server actions and route handlers.
 *
 * The split between `serverFetch` and `actionFetch` is deliberate. React forbids
 * writing a cookie while rendering, so a component may only *use* a token, while
 * an action may rotate one. The middleware refreshes ahead of every navigation,
 * which is what makes the render-time restriction harmless rather than a hole.
 *
 * Built as a factory because the two dashboards differ in exactly three ways -
 * the cookie they own, the roles they admit, and where they send someone who is
 * turned away - and in no other way at all. Keeping one implementation means a
 * fix to the refresh dance cannot land in one dashboard and be forgotten in the
 * other.
 */
export type SessionConfig = {
  /** Distinct per app: see the note in session-cookie.ts. */
  cookieName: string;
  /**
   * Who this dashboard is for. A token can be perfectly valid and still not be
   * a key to this building.
   */
  allowedRoles: readonly UserRole[];
  loginPath: string;
};

export type SessionLayer = {
  readSession: () => Promise<Session | null>;
  writeSession: (session: Session) => Promise<void>;
  endSession: () => Promise<void>;
  serverFetch: <T>(path: string, options?: RequestInitOptions) => Promise<T>;
  actionFetch: <T>(path: string, options?: RequestInitOptions) => Promise<T>;
  currentUser: () => Promise<AuthUser>;
};

type RequestInitOptions = Parameters<typeof apiRequest>[2];

export function createSessionLayer(config: SessionConfig): SessionLayer {
  const { cookieName, allowedRoles, loginPath } = config;

  async function readSession(): Promise<Session | null> {
    const store = await cookies();
    return decodeSession(store.get(cookieName)?.value);
  }

  /** Writes the session cookie. Only legal inside a server action or route handler. */
  async function writeSession(session: Session): Promise<void> {
    const store = await cookies();
    store.set(cookieName, encodeSession(session), sessionCookieOptions(isSecureDeployment()));
  }

  /** Ends the session at both ends: revoked at the API, then cleared here. */
  async function endSession(): Promise<void> {
    const session = await readSession();
    if (session !== null) await revokeSession(session.refreshToken);

    const store = await cookies();
    store.delete(cookieName);
  }

  async function rotate(session: Session): Promise<Session> {
    let next: Session;
    try {
      next = await refreshSession(session.refreshToken);
    } catch {
      const store = await cookies();
      store.delete(cookieName);
      redirect(`${loginPath}?reason=expired`);
    }

    await writeSession(next);
    return next;
  }

  /**
   * A request made while rendering.
   *
   * An expired or revoked token here means the session is genuinely over - the
   * middleware would have refreshed a merely stale one - so the only honest
   * answer is to send the user back to the sign-in screen rather than render a
   * page full of empty panels.
   */
  async function serverFetch<T>(path: string, options: RequestInitOptions = {}): Promise<T> {
    const session = await readSession();
    if (session === null) redirect(loginPath);

    try {
      return await apiRequest<T>(path, session.accessToken, options);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        redirect(`${loginPath}?reason=expired`);
      }
      throw error;
    }
  }

  /**
   * A request made from a server action, which may rotate the session.
   *
   * Refreshes up front when the token is close to expiry, and once more if the
   * API rejects it anyway. The retry is capped at one: a second 401 with a token
   * minted seconds earlier is a revoked session, not a race.
   */
  async function actionFetch<T>(path: string, options: RequestInitOptions = {}): Promise<T> {
    let session = await readSession();
    if (session === null) redirect(loginPath);

    if (isExpiring(session)) {
      session = await rotate(session);
    }

    try {
      return await apiRequest<T>(path, session.accessToken, options);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;

      const rotated = await rotate(session);
      return apiRequest<T>(path, rotated.accessToken, options);
    }
  }

  /**
   * The signed-in member of staff, re-read from the API rather than trusted from
   * the cookie: role and branch are the API's to state, and a token minted
   * before a transfer would otherwise keep pointing at the old branch.
   *
   * `cache` dedupes this across a single render, so a layout and three panels
   * asking who is signed in cost one request.
   */
  const currentUser = cache(async (): Promise<AuthUser> => {
    const user = await serverFetch<AuthUser>('/auth/me');

    if (!allowedRoles.includes(user.role)) {
      redirect(`${loginPath}?reason=forbidden`);
    }

    return user;
  });

  return { readSession, writeSession, endSession, serverFetch, actionFetch, currentUser };
}
