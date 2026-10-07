/**
 * Reading a search parameter safely.
 *
 * Next hands back `string | string[] | undefined`, because `?status=a&status=b`
 * is legal in a URL and anyone can type one. Every list screen needs the same
 * narrowing, and a page that forgot it would pass an array to a query string
 * builder and fail in a way that looks like an API fault.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

/** The first value, or undefined when absent or blank. */
export function param(params: SearchParams, key: string): string | undefined {
  const value = params[key];
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first.length === 0 ? undefined : first;
}

/** A page number that is always a positive integer, whatever the URL said. */
export function pageParam(params: SearchParams): number {
  const parsed = Number.parseInt(param(params, 'page') ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * Narrows a parameter to a known enum member.
 *
 * An unrecognised value becomes `undefined` - "show everything" - rather than
 * being forwarded to the API to be rejected. A stale bookmark should degrade to
 * an unfiltered list, not to an error page.
 */
export function enumParam<T extends string>(
  params: SearchParams,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = param(params, key);
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}
