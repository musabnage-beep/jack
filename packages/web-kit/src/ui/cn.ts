/**
 * Joins class names, dropping anything falsy.
 *
 * Deliberately not `clsx` plus `tailwind-merge`: nothing here overrides a
 * utility conditionally, so a conflict resolver would be two dependencies
 * solving a problem this app does not have.
 */
export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}
