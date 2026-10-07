import 'server-only';

import type { AuthSession, AuthUser } from '@jack/contracts';

import { ApiError, toApiError } from './api-error';
import { apiUrl } from './env';
import type { Session } from './session-cookie';

/**
 * The only door to the backend.
 *
 * Every request originates in the Next server process, never the browser, so
 * the access token is attached here and never travels to a page. Callers pass
 * the session explicitly rather than reaching for a cookie, which keeps this
 * module usable from a server component, a server action and the middleware
 * alike, and makes it obvious that no request is silently unauthenticated.
 *
 * `x-client: server` tells the API this caller has no browser cookie jar, so
 * refresh tokens come back in the response body where this process can store
 * them itself.
 */

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

type RequestOptions = {
  method?: Method;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Seconds to cache. Omit for the default of no caching, which is what a dashboard wants. */
  revalidate?: number;
  headers?: Record<string, string>;
};

export async function apiRequest<T>(
  path: string,
  accessToken: string | null,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, query, revalidate, headers = {} } = options;

  const url = new URL(`${apiUrl()}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        accept: 'application/json',
        'x-client': 'server',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // A dashboard shows the queue as it is now; a cached order board is a wrong one.
      ...(revalidate === undefined ? { cache: 'no-store' as const } : { next: { revalidate } }),
    });
  } catch {
    throw ApiError.network('Could not reach the server. Check your connection and try again.');
  }

  // 204 and an empty 200 both have nothing to parse.
  const text = await response.text();
  const payload: unknown = text.length > 0 ? safeJson(text) : null;

  if (!response.ok) {
    throw toApiError(response.status, payload, `Request failed with status ${response.status}`);
  }

  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // An HTML error page from a proxy is not the API speaking.
    return null;
  }
}

/* --------------------------------- session --------------------------------- */

/** Turns the API's session response into the shape this app stores. */
function toStoredSession(auth: AuthSession): Session {
  const refreshToken = auth.tokens.refreshToken;
  if (refreshToken === undefined) {
    // Only reachable if the API stopped honouring `x-client: server`, in which
    // case signing in would appear to work and then silently expire in minutes.
    throw new Error('The API withheld the refresh token from a server-side client');
  }

  return {
    accessToken: auth.tokens.accessToken,
    refreshToken,
    expiresAt: Date.now() + auth.tokens.expiresIn * 1000,
  };
}

export async function staffLogin(
  email: string,
  password: string,
): Promise<{ session: Session; user: AuthUser }> {
  const auth = await apiRequest<AuthSession>('/auth/staff/login', null, {
    method: 'POST',
    body: { email, password },
  });

  return { session: toStoredSession(auth), user: auth.user };
}

/**
 * Exchanges a refresh token for a fresh pair.
 *
 * The API rotates on every use, so the returned session must be stored or the
 * old token is spent for nothing and the user is logged out on the next hop.
 */
export async function refreshSession(refreshToken: string): Promise<Session> {
  const auth = await apiRequest<AuthSession>('/auth/refresh', null, {
    method: 'POST',
    body: { refreshToken },
  });

  return toStoredSession(auth);
}

export async function revokeSession(refreshToken: string): Promise<void> {
  try {
    await apiRequest<null>('/auth/logout', null, { method: 'POST', body: { refreshToken } });
  } catch {
    // Signing out locally must succeed even when the API cannot be reached; the
    // token expires on its own, and refusing to clear the cookie would strand
    // the user on a screen they asked to leave.
  }
}
