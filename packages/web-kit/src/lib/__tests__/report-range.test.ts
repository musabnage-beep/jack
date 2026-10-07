import { describe, expect, it } from 'vitest';

import { REPORT_RANGES, asReportRange } from '../report-range';

/**
 * The range comes off a query string, so it comes off the open internet. What
 * matters is that an unrecognised value renders a report rather than a 500: a
 * hand-edited URL is a curiosity, not an outage.
 */
describe('asReportRange', () => {
  it('resolves a known key', () => {
    expect(asReportRange('week').days).toBe(6);
    expect(asReportRange('month').days).toBe(29);
  });

  it('falls back to today for anything else', () => {
    expect(asReportRange(undefined).key).toBe('today');
    expect(asReportRange('bogus').key).toBe('today');
    expect(asReportRange('').key).toBe('today');
  });

  it('reads the first of a repeated parameter', () => {
    // `?range=week&range=month` arrives as an array; picking one beats failing.
    expect(asReportRange(['week', 'month']).key).toBe('week');
    expect(asReportRange([]).key).toBe('today');
  });

  it('keeps every range distinct and ordered from shortest to longest', () => {
    const days = REPORT_RANGES.map((range) => range.days);
    expect(days).toStrictEqual([...days].sort((a, b) => a - b));
    expect(new Set(REPORT_RANGES.map((range) => range.key)).size).toBe(REPORT_RANGES.length);
  });
});
