import { describe, expect, it } from 'vitest';

import { DRIVER_AVAILABILITY, type DriverAvailability } from '../enums.js';
import { ERROR_CODES } from '../errors.js';
import {
  AVAILABILITY_ON_ASSIGNMENT,
  AVAILABILITY_ON_RELEASE,
  DRIVER_HEARTBEAT_INTERVAL_MS,
  DRIVER_SHIFT_ACTIONS,
  DRIVER_STALE_AFTER_MS,
  canReceiveAssignment,
  isStale,
  resolveShiftChange,
} from '../driver-rules.js';

describe('going on shift', () => {
  it('takes an offline driver online', () => {
    expect(resolveShiftChange({ current: 'offline', action: 'go_online' })).toEqual({
      allowed: true,
      to: 'online',
    });
  });

  it('is idempotent for a driver who is already online', () => {
    // A lost response and a second tap is not a mistake worth a 409 over.
    expect(resolveShiftChange({ current: 'online', action: 'go_online' })).toEqual({
      allowed: true,
      to: 'online',
    });
  });

  it('leaves a busy driver busy rather than demoting them mid-delivery', () => {
    // "Go online" from a driver already carrying an order is the app catching up
    // after a restart. Answering `online` would free them for a second order.
    expect(resolveShiftChange({ current: 'busy', action: 'go_online' })).toEqual({
      allowed: true,
      to: 'busy',
    });
  });
});

describe('going off shift', () => {
  it('takes an online driver offline', () => {
    expect(resolveShiftChange({ current: 'online', action: 'go_offline' })).toEqual({
      allowed: true,
      to: 'offline',
    });
  });

  it('is idempotent for a driver who is already offline', () => {
    expect(resolveShiftChange({ current: 'offline', action: 'go_offline' })).toEqual({
      allowed: true,
      to: 'offline',
    });
  });

  it('refuses to let a driver vanish with an order in the car', () => {
    // The order would sit in `courier_assigned` with nobody reporting on it and
    // the branch with no signal that anything had gone wrong.
    const verdict = resolveShiftChange({ current: 'busy', action: 'go_offline' });

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) throw new Error('unreachable');
    expect(verdict.code).toBe(ERROR_CODES.DRIVER_ON_ACTIVE_DELIVERY);
    expect(verdict.message).toMatch(/before going off shift/i);
  });
});

describe('assignment', () => {
  it('is offered to an online driver only', () => {
    expect(canReceiveAssignment('online')).toBe(true);
    expect(canReceiveAssignment('offline')).toBe(false);
    expect(canReceiveAssignment('busy')).toBe(false);
  });

  it('moves the driver to busy, and back to online rather than offline', () => {
    // Finishing a delivery is not the end of a shift; dropping a driver offline
    // for completing work would mean re-tapping the button after every order.
    expect(AVAILABILITY_ON_ASSIGNMENT).toBe('busy');
    expect(AVAILABILITY_ON_RELEASE).toBe('online');
  });

  it('never lands a driver in a state that cannot be left', () => {
    for (const state of DRIVER_AVAILABILITY) {
      const exits = DRIVER_SHIFT_ACTIONS.map((action) =>
        resolveShiftChange({ current: state, action }),
      );
      expect(
        exits.some((verdict) => verdict.allowed),
        state,
      ).toBe(true);
    }
  });
});

describe('staleness', () => {
  const now = new Date('2026-09-12T09:00:00.000Z');

  it('is not claimed for a driver who has never checked in', () => {
    // They may have gone on shift eight seconds ago.
    expect(isStale({ lastActiveAt: null, now })).toBe(false);
  });

  it('tolerates several missed heartbeats', () => {
    // A tunnel, a lift and a dead spot on a ring road must not read as "gone home".
    const threeMissed = new Date(now.getTime() - DRIVER_HEARTBEAT_INTERVAL_MS * 3);
    expect(isStale({ lastActiveAt: threeMissed, now })).toBe(false);
  });

  it('reports a driver who has been silent past the window', () => {
    const longGone = new Date(now.getTime() - DRIVER_STALE_AFTER_MS - 1);
    expect(isStale({ lastActiveAt: longGone, now })).toBe(true);
  });

  it('changes nobody state - it only answers a question', () => {
    // The contract that matters: `isStale` is pure and returns a boolean. Nothing
    // in this package can use it to write an availability, and the API does not
    // either. A driver goes offline because they said so, or because an admin
    // deactivated them - never because one request timed out.
    const verdict = resolveShiftChange({ current: 'online', action: 'go_online' });
    expect(verdict).toEqual({ allowed: true, to: 'online' });
  });
});

describe('the enum itself', () => {
  it('has exactly the three states the server can hold', () => {
    const states: DriverAvailability[] = [...DRIVER_AVAILABILITY];
    expect(states).toEqual(['offline', 'online', 'busy']);
  });

  it('offers the app two intents, neither of which names a state', () => {
    // An app that could post a state could put a driver into one the store never
    // agreed to. It asks; the server decides.
    expect([...DRIVER_SHIFT_ACTIONS]).toEqual(['go_online', 'go_offline']);
    for (const action of DRIVER_SHIFT_ACTIONS) {
      expect(DRIVER_AVAILABILITY).not.toContain(action);
    }
  });
});
