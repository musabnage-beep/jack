/**
 * The API's error envelope, kept in one shape the whole dashboard can render.
 *
 * Every failure surfaces as one of these, including the ones that never reached
 * the API at all - a dropped connection is as real to the user as a 409, and a
 * screen that only handled HTTP statuses would show nothing when the network
 * went away.
 */

export type ApiErrorKind = 'http' | 'network' | 'unauthorized';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly code: string;
  /** Field-level messages from a 422, keyed by field name. */
  readonly details: Record<string, string[]> | null;

  constructor(params: {
    kind: ApiErrorKind;
    status: number;
    code: string;
    message: string;
    details?: Record<string, string[]> | null;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.kind = params.kind;
    this.status = params.status;
    this.code = params.code;
    this.details = params.details ?? null;
  }

  static network(message: string): ApiError {
    return new ApiError({ kind: 'network', status: 0, code: 'NETWORK_UNAVAILABLE', message });
  }

  /** The first message for a field, for rendering under an input. */
  fieldError(field: string): string | undefined {
    return this.details?.[field]?.[0];
  }
}

/**
 * Reads the API's envelope out of a failed response.
 *
 * Falls back to the status text rather than inventing a message: a proxy or a
 * crash can return HTML, and claiming to know what it said would be a lie.
 */
export function toApiError(status: number, body: unknown, fallback: string): ApiError {
  const envelope = body as
    { code?: unknown; message?: unknown; details?: unknown } | null | undefined;

  const code = typeof envelope?.code === 'string' ? envelope.code : 'UNEXPECTED_ERROR';
  const message = typeof envelope?.message === 'string' ? envelope.message : fallback;

  return new ApiError({
    kind: status === 401 || status === 403 ? 'unauthorized' : 'http',
    status,
    code,
    message,
    details: isFieldErrors(envelope?.details) ? envelope.details : null,
  });
}

function isFieldErrors(value: unknown): value is Record<string, string[]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  return Object.values(value).every(
    (entry) => Array.isArray(entry) && entry.every((item) => typeof item === 'string'),
  );
}
