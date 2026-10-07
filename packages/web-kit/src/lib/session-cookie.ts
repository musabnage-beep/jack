/**
 * A dashboard's own session cookie.
 *
 * The API issues its refresh token as a `sameSite=strict` cookie scoped to
 * `/api/v1/auth`, which a browser on http://localhost:3001 could never send. So
 * the browser is not the client here: the Next server is, and it keeps both
 * tokens in this httpOnly cookie of its own.
 *
 * Nothing in here is secret from the holder - the cookie carries the very tokens
 * that authenticate them, so signing it would protect nothing. What matters is
 * that no script can read it and that the API still verifies every token itself.
 *
 * Kept free of `next/headers` so the middleware, which runs on the edge runtime,
 * can use the same code as the server components.
 *
 * Each dashboard names its own cookie. Sharing one would mean that signing into
 * the Admin Dashboard silently signed you into the Employee Dashboard as well -
 * same host, same cookie, whichever role the last login happened to carry.
 */

/** Refresh this far ahead of expiry, so a slow request cannot outlive its token. */
export const REFRESH_SKEW_MS = 60_000;

export type Session = {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds at which the access token stops being accepted. */
  expiresAt: number;
};

type Wire = { a: string; r: string; e: number };

export function encodeSession(session: Session): string {
  const wire: Wire = { a: session.accessToken, r: session.refreshToken, e: session.expiresAt };
  // JWTs and a number are pure ASCII, so btoa is safe without an escape pass.
  return btoa(JSON.stringify(wire));
}

/** Returns null for anything that is not a session this app wrote. */
export function decodeSession(raw: string | undefined): Session | null {
  if (raw === undefined || raw.length === 0) return null;

  try {
    const parsed: unknown = JSON.parse(atob(raw));
    if (typeof parsed !== 'object' || parsed === null) return null;

    const { a, r, e } = parsed as Partial<Wire>;
    if (typeof a !== 'string' || typeof r !== 'string' || typeof e !== 'number') return null;
    if (a.length === 0 || r.length === 0) return null;

    return { accessToken: a, refreshToken: r, expiresAt: e };
  } catch {
    // A truncated or tampered cookie is simply not a session.
    return null;
  }
}

export function isExpiring(session: Session, now = Date.now()): boolean {
  return session.expiresAt - now <= REFRESH_SKEW_MS;
}

export function sessionCookieOptions(secure: boolean): {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    // Lax, not strict: a bookmarked deep link must still arrive signed in.
    sameSite: 'lax',
    secure,
    path: '/',
    // Matches the API's refresh-token lifetime; the cookie should not outlive it.
    maxAge: 30 * 24 * 60 * 60,
  };
}
