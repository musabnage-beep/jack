/**
 * Server-only configuration.
 *
 * `API_URL` has no NEXT_PUBLIC_ prefix on purpose: the browser never learns the
 * API's address, because the browser never talks to it. Reading these lazily
 * rather than at module load means a missing value fails a request with a clear
 * message instead of crashing the whole server at boot.
 *
 * The map key below is the single exception to the first rule, and the comment on
 * it explains why the exception is forced rather than chosen.
 */

export function apiUrl(): string {
  const value = process.env['API_URL'];
  if (value === undefined || value.length === 0) {
    throw new Error(
      'API_URL is not set. Point it at the Jack Market API, e.g. http://localhost:4000/api/v1',
    );
  }
  return value.replace(/\/+$/, '');
}

/**
 * The Maps JavaScript key - the one value here that is meant to be seen.
 *
 * `NEXT_PUBLIC_` because the browser fetches tiles from Google itself and there
 * is no proxying a map, so this key is in the bundle by necessity rather than by
 * oversight. Google's protection for it is referrer restriction, not secrecy, and
 * it is deliberately a different key from the API's server-side Directions key, so
 * that lifting it out of a page buys tiles rather than a routing bill.
 *
 * Undefined is a supported deployment rather than a failure - the dashboards show
 * the position, the status and the arrival time as text and omit only the picture
 * - which is why this returns rather than throws, unlike `apiUrl`.
 */
export function mapsBrowserKey(): string | undefined {
  const value = process.env['NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY'];
  return value === undefined || value.length === 0 ? undefined : value;
}

/** Cookies are only marked Secure where there is TLS to protect them. */
export function isSecureDeployment(): boolean {
  return process.env.NODE_ENV === 'production';
}
