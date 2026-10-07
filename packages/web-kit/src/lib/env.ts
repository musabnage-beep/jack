/**
 * Server-only configuration.
 *
 * `API_URL` has no NEXT_PUBLIC_ prefix on purpose: the browser never learns the
 * API's address, because the browser never talks to it. Reading these lazily
 * rather than at module load means a missing value fails a request with a clear
 * message instead of crashing the whole server at boot.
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

/** Cookies are only marked Secure where there is TLS to protect them. */
export function isSecureDeployment(): boolean {
  return process.env.NODE_ENV === 'production';
}
