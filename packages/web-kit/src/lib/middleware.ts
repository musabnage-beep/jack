import { NextResponse, type NextRequest } from 'next/server';

import { decodeSession, encodeSession, isExpiring, sessionCookieOptions } from './session-cookie';
import type { Session } from './session-cookie';

/**
 * The gate, and the only place a token is refreshed before a page renders.
 *
 * React will not let a component write a cookie while rendering, so a rotated
 * token could never be stored from inside a page. Doing it here - once, ahead of
 * the navigation - means every server component downstream can simply use the
 * access token it is handed and trust that it is live.
 *
 * The API's own refresh cookie is `sameSite=strict` and scoped to `/api/v1/auth`,
 * so it is unusable from a dashboard's origin. This process holds the refresh
 * token instead and presents it in the request body.
 *
 * This runs on the edge runtime, so it deliberately imports nothing but
 * `next/server` and the pure cookie codec - no `next/headers`, no Node built-ins.
 *
 * Shared by both dashboards on purpose: an expiry window that is handled
 * correctly in one app and subtly wrong in the other is how a signed-out user
 * ends up staring at a broken page.
 */
export type SessionMiddlewareConfig = {
  cookieName: string;
  /** Paths reachable without a session; a signed-in visitor is sent home instead. */
  publicPaths: readonly string[];
  loginPath: string;
};

export function createSessionMiddleware(
  config: SessionMiddlewareConfig,
): (request: NextRequest) => Promise<NextResponse> {
  const { cookieName, loginPath } = config;
  const publicPaths = new Set(config.publicPaths);

  return async function middleware(request: NextRequest): Promise<NextResponse> {
    const { pathname, search } = request.nextUrl;
    const session = decodeSession(request.cookies.get(cookieName)?.value);

    if (publicPaths.has(pathname)) {
      // Someone already signed in has no business on the sign-in screen.
      return session === null
        ? NextResponse.next()
        : NextResponse.redirect(new URL('/', request.url));
    }

    if (session === null) {
      const login = new URL(loginPath, request.url);
      // Remember where they were headed, so signing in resumes the journey.
      if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
      return NextResponse.redirect(login);
    }

    if (!isExpiring(session)) return NextResponse.next();

    const refreshed = await refresh(session.refreshToken);

    if (refreshed === null) {
      const login = new URL(loginPath, request.url);
      login.searchParams.set('reason', 'expired');
      const response = NextResponse.redirect(login);
      response.cookies.delete(cookieName);
      return response;
    }

    const response = NextResponse.next();
    response.cookies.set(
      cookieName,
      encodeSession(refreshed),
      sessionCookieOptions(process.env.NODE_ENV === 'production'),
    );
    return response;
  };
}

/** Returns null when the refresh token is spent, revoked or unreachable. */
async function refresh(refreshToken: string): Promise<Session | null> {
  const base = process.env['API_URL'];
  if (base === undefined || base.length === 0) return null;

  try {
    const response = await fetch(`${base.replace(/\/+$/, '')}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client': 'server' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });

    if (!response.ok) return null;

    const body = (await response.json()) as {
      tokens?: { accessToken?: unknown; refreshToken?: unknown; expiresIn?: unknown };
    };
    const tokens = body.tokens;

    if (
      typeof tokens?.accessToken !== 'string' ||
      typeof tokens.refreshToken !== 'string' ||
      typeof tokens.expiresIn !== 'number'
    ) {
      return null;
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: Date.now() + tokens.expiresIn * 1000,
    };
  } catch {
    // The API being briefly unreachable is not proof the session is over, but a
    // page rendered with a dead token would fail anyway - and more confusingly.
    return null;
  }
}
