import { describe, expect, it } from 'vitest';

import {
  dateOnly,
  isoToRiyadhInput,
  minutesSince,
  riyadhDayStart,
  riyadhInputToIso,
} from '../format';

/**
 * The zone arithmetic, which is the part of this module that can be wrong
 * silently.
 *
 * Nothing here asserts a formatted Arabic string. `ar-SA` resolves to the Umm
 * al-Qura calendar, so the exact output is an ICU detail that varies by Node
 * build; what must hold is the *day boundary*, and that is tested by comparing
 * two instants rather than by matching text. A dropped `timeZone` option is
 * exactly the bug that survives a snapshot test run in UTC and then puts a 1am
 * order on yesterday's report.
 */

// 2026-03-15T21:30Z is 2026-03-16 00:30 in Riyadh: a different date either side
// of the boundary, which is the whole point of the fixture.
const AFTER_RIYADH_MIDNIGHT = Date.UTC(2026, 2, 15, 21, 30);

describe('riyadhDayStart', () => {
  it('starts the day on the store clock, not on UTC', () => {
    expect(riyadhDayStart(0, AFTER_RIYADH_MIDNIGHT)).toBe('2026-03-15T21:00:00.000Z');
  });

  it('counts days back from that boundary', () => {
    expect(riyadhDayStart(1, AFTER_RIYADH_MIDNIGHT)).toBe('2026-03-14T21:00:00.000Z');
    expect(riyadhDayStart(29, AFTER_RIYADH_MIDNIGHT)).toBe('2026-02-14T21:00:00.000Z');
  });

  it('does not roll over early for an instant still inside the Riyadh day', () => {
    // 20:59Z is 23:59 Riyadh - the same day as 00:30 the next UTC morning is not.
    const beforeMidnight = Date.UTC(2026, 2, 15, 20, 59);
    expect(riyadhDayStart(0, beforeMidnight)).toBe('2026-03-14T21:00:00.000Z');
  });
});

describe('riyadhInputToIso', () => {
  it('reads a zoneless box as Riyadh wall-clock time', () => {
    expect(riyadhInputToIso('2026-03-16T00:00')).toBe('2026-03-15T21:00:00.000Z');
  });

  it('accepts the seconds some browsers append', () => {
    expect(riyadhInputToIso('2026-03-16T00:00:00')).toBe('2026-03-15T21:00:00.000Z');
  });

  it('returns null for anything unparseable rather than an invalid instant', () => {
    expect(riyadhInputToIso('')).toBeNull();
    expect(riyadhInputToIso('nonsense')).toBeNull();
    expect(riyadhInputToIso('2026-13-40T99:99')).toBeNull();
  });
});

describe('isoToRiyadhInput', () => {
  it('fills the box with the time the store would read off its own clock', () => {
    expect(isoToRiyadhInput('2026-03-15T21:00:00.000Z')).toBe('2026-03-16T00:00');
  });

  it('round-trips with riyadhInputToIso', () => {
    const typed = '2026-07-01T18:45';
    const stored = riyadhInputToIso(typed);
    expect(stored).not.toBeNull();
    expect(isoToRiyadhInput(stored as string)).toBe(typed);
  });

  it('yields an empty box rather than throwing on a bad instant', () => {
    expect(isoToRiyadhInput('not a date')).toBe('');
  });
});

describe('dateOnly', () => {
  it('groups by the Riyadh day, not the UTC one', () => {
    // 21:30Z on the 15th and 10:00Z on the 16th are the same day in Riyadh.
    expect(dateOnly('2026-03-15T21:30:00.000Z')).toBe(dateOnly('2026-03-16T10:00:00.000Z'));
  });

  it('still separates genuinely different days', () => {
    expect(dateOnly('2026-03-15T10:00:00.000Z')).not.toBe(dateOnly('2026-03-16T10:00:00.000Z'));
  });
});

describe('minutesSince', () => {
  const placed = '2026-03-15T12:00:00.000Z';

  it('floors to whole minutes waited', () => {
    expect(minutesSince(placed, Date.UTC(2026, 2, 15, 12, 7, 59))).toBe(7);
  });

  it('never goes negative for a clock that is slightly behind', () => {
    // A future timestamp means the two clocks disagree, not that the order has
    // been waiting for minus four minutes.
    expect(minutesSince(placed, Date.UTC(2026, 2, 15, 11, 56))).toBe(0);
  });
});
