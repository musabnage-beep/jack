/**
 * The windows a report can be asked for.
 *
 * Both dashboards offer the same three, and they mean the same thing in each:
 * `days` counts back in whole Riyadh days from the start of today, so "آخر ٧
 * أيام" includes today and the six before it rather than a rolling 168 hours.
 * Two screens that labelled the same range differently would give two different
 * answers to the same question.
 */
export type ReportRange = { key: string; label: string; days: number };

// A tuple, not an array: `REPORT_RANGES[0]` is then known to exist, which is
// what lets the fallback below be total without an assertion.
export const REPORT_RANGES = [
  { key: 'today', label: 'اليوم', days: 0 },
  { key: 'week', label: 'آخر ٧ أيام', days: 6 },
  { key: 'month', label: 'آخر ٣٠ يوماً', days: 29 },
] as const satisfies readonly ReportRange[];

/** A hand-edited query string falls back to today rather than failing the page. */
export function asReportRange(value: string | string[] | undefined): ReportRange {
  const first = Array.isArray(value) ? value[0] : value;
  return REPORT_RANGES.find((range) => range.key === first) ?? REPORT_RANGES[0];
}
