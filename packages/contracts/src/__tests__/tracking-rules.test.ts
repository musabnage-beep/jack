import { describe, expect, it } from 'vitest';

import { distanceMeters } from '../catalog-rules.js';
import { ORDER_STATUSES } from '../enums.js';
import { WS_EVENTS, orderRoom } from '../events.js';
import { locationFixSchema, locationReportSchema } from '../schemas/tracking.js';
import {
  LOCATION_BATCH_MAX,
  LOCATION_DISTANCE_THRESHOLD_METERS,
  LOCATION_FUTURE_SKEW_MS,
  LOCATION_HEARTBEAT_INTERVAL_MS,
  LOCATION_MAX_AGE_MS,
  LOCATION_QUEUE_MAX,
  LOCATION_STALE_AFTER_MS,
  TRACKING_STATUSES,
  acceptFixTimestamp,
  isLocationStale,
  isNewerFix,
  isTrackingActive,
  locationAgeMs,
  shouldReportFix,
} from '../tracking-rules.js';

const RIYADH = { latitude: 24.7136, longitude: 46.6753 };

describe('the tracking window', () => {
  it('opens when the goods leave the branch and not before', () => {
    expect(isTrackingActive('out_for_delivery')).toBe(true);
    // A driver riding in to collect is at work, but is not yet carrying this
    // customer's order. Broadcasting them would be tracking a person.
    expect(isTrackingActive('driver_accepted')).toBe(false);
    expect(isTrackingActive('driver_at_store')).toBe(false);
    expect(isTrackingActive('picked_up')).toBe(false);
  });

  it('stays open while the driver is at the kerb looking for the door', () => {
    expect(isTrackingActive('arrived')).toBe(true);
  });

  it('closes on every ending, including the ones that are not terminal', () => {
    expect(isTrackingActive('delivered')).toBe(false);
    expect(isTrackingActive('cancelled')).toBe(false);
    // The trap: `delivery_failed` is not terminal - the branch may retry it - so
    // a window defined as "not terminal" would keep a customer's map alive on a
    // delivery that never arrived.
    expect(isTrackingActive('delivery_failed')).toBe(false);
  });

  it('is a whitelist, so a new status is untracked until someone decides', () => {
    const tracked = ORDER_STATUSES.filter(isTrackingActive);
    expect(tracked).toEqual([...TRACKING_STATUSES]);
  });
});

describe('deciding to send a fix', () => {
  const at = (msFromStart: number): Date => new Date(1_780_000_000_000 + msFromStart);

  it('always sends the first one', () => {
    // The one case where the customer has nothing at all to look at.
    expect(shouldReportFix({ last: null, next: { at: at(0), coordinates: RIYADH } })).toBe(true);
  });

  it('stays quiet for a driver who has barely moved', () => {
    const next = { latitude: RIYADH.latitude + 0.0001, longitude: RIYADH.longitude };
    expect(
      shouldReportFix({
        last: { at: at(0), coordinates: RIYADH },
        next: { at: at(15_000), coordinates: next },
      }),
    ).toBe(false);
  });

  it('sends once the driver has covered the threshold', () => {
    const next = { latitude: RIYADH.latitude + 0.001, longitude: RIYADH.longitude };
    expect(distanceMeters(RIYADH, next)).toBeGreaterThan(LOCATION_DISTANCE_THRESHOLD_METERS);
    expect(
      shouldReportFix({
        last: { at: at(0), coordinates: RIYADH },
        next: { at: at(15_000), coordinates: next },
      }),
    ).toBe(true);
  });

  it('sends anyway for a driver stuck at a level crossing', () => {
    // Distance alone would go silent here, and silence is indistinguishable from
    // a dead phone.
    expect(
      shouldReportFix({
        last: { at: at(0), coordinates: RIYADH },
        next: { at: at(LOCATION_HEARTBEAT_INTERVAL_MS), coordinates: RIYADH },
      }),
    ).toBe(true);
  });
});

describe('an old packet may not undo a new one', () => {
  const later = new Date('2026-09-12T09:05:00.000Z');
  const earlier = new Date('2026-09-12T09:01:00.000Z');

  it('accepts the first fix of a delivery', () => {
    expect(isNewerFix({ incomingAt: earlier, storedAt: null })).toBe(true);
  });

  it('accepts a fix taken after the one on file', () => {
    expect(isNewerFix({ incomingAt: later, storedAt: earlier })).toBe(true);
  });

  it('refuses a queue flushing behind a fix taken on the pavement outside', () => {
    // The whole stale-packet guard: a phone leaving a tunnel uploads four real
    // minutes of history, and a naive UPDATE would teleport the driver back.
    expect(isNewerFix({ incomingAt: earlier, storedAt: later })).toBe(false);
  });

  it('treats a replayed upload as a no-op rather than a coin toss', () => {
    expect(isNewerFix({ incomingAt: later, storedAt: later })).toBe(false);
  });
});

describe('a timestamp the server can use at all', () => {
  const now = new Date('2026-09-12T09:00:00.000Z');

  it('takes a fix from a moment ago', () => {
    expect(acceptFixTimestamp({ recordedAt: new Date(now.getTime() - 5_000), now })).toEqual({
      accepted: true,
    });
  });

  it('takes a fix that sat in a queue through a long dead spot', () => {
    const queued = new Date(now.getTime() - 20 * 60_000);
    expect(acceptFixTimestamp({ recordedAt: queued, now }).accepted).toBe(true);
  });

  it('drops a replay of yesterday rather than restamping it as now', () => {
    // Clamping to "now" would stamp a made-up time on a real measurement, which
    // is precisely the invention this feature must not commit.
    const ancient = new Date(now.getTime() - LOCATION_MAX_AGE_MS - 1);
    expect(acceptFixTimestamp({ recordedAt: ancient, now })).toEqual({
      accepted: false,
      reason: 'too_old',
    });
  });

  it('tolerates a phone clock that drifts forward a little', () => {
    const ahead = new Date(now.getTime() + LOCATION_FUTURE_SKEW_MS - 1_000);
    expect(acceptFixTimestamp({ recordedAt: ahead, now }).accepted).toBe(true);
  });

  it('refuses one that drifts forward enough to break ordering', () => {
    const ahead = new Date(now.getTime() + LOCATION_FUTURE_SKEW_MS + 1_000);
    expect(acceptFixTimestamp({ recordedAt: ahead, now })).toEqual({
      accepted: false,
      reason: 'in_future',
    });
  });
});

describe('freshness is shown, never faked', () => {
  const now = new Date('2026-09-12T09:00:00.000Z');

  it('reports the age a screen puts in "آخر تحديث منذ ..."', () => {
    const recordedAt = new Date(now.getTime() - 125_000);
    expect(locationAgeMs({ recordedAt, now })).toBe(125_000);
  });

  it('never reports a negative age from a phone running fast', () => {
    const recordedAt = new Date(now.getTime() + 30_000);
    expect(locationAgeMs({ recordedAt, now })).toBe(0);
  });

  it('calls a fix stale well before a driver is called stale', () => {
    // They measure different things. A dot on a moving map goes wrong in
    // seconds; a driver's shift can afford to be patient.
    const old = new Date(now.getTime() - LOCATION_STALE_AFTER_MS - 1);
    expect(isLocationStale({ recordedAt: old, now })).toBe(true);
    expect(isLocationStale({ recordedAt: new Date(now.getTime() - 30_000), now })).toBe(false);
  });
});

describe('distance', () => {
  it('is zero for a phone that has not moved', () => {
    expect(distanceMeters(RIYADH, RIYADH)).toBe(0);
  });

  it('is symmetric', () => {
    const other = { latitude: 24.72, longitude: 46.69 };
    expect(distanceMeters(RIYADH, other)).toBeCloseTo(distanceMeters(other, RIYADH), 6);
  });

  it('matches a known separation closely enough to decide on a radio', () => {
    // One thousandth of a degree of latitude is ~111 m anywhere on earth.
    const north = { latitude: RIYADH.latitude + 0.001, longitude: RIYADH.longitude };
    expect(distanceMeters(RIYADH, north)).toBeGreaterThan(110);
    expect(distanceMeters(RIYADH, north)).toBeLessThan(113);
  });
});

describe('the fix a client is allowed to post', () => {
  const valid = {
    latitude: 24.7136,
    longitude: 46.6753,
    accuracy: 12.5,
    speed: 8.3,
    heading: 217,
    recordedAt: '2026-09-12T09:00:00.000Z',
  };

  it('accepts a complete reading', () => {
    expect(locationFixSchema.parse(valid)).toMatchObject({ latitude: 24.7136, heading: 217 });
  });

  it('accepts a cold fix that knows neither speed nor heading', () => {
    const parsed = locationFixSchema.parse({
      latitude: valid.latitude,
      longitude: valid.longitude,
      speed: null,
      heading: null,
      recordedAt: valid.recordedAt,
    });
    // Null, not zero. A heading of 0 means due north, which is a different claim.
    expect(parsed.speed).toBeNull();
    expect(parsed.heading).toBeNull();
  });

  it('refuses a fix with no time on it', () => {
    const { recordedAt: _dropped, ...withoutTime } = valid;
    expect(locationFixSchema.safeParse(withoutTime).success).toBe(false);
  });

  it('refuses coordinates that are not on earth', () => {
    expect(locationFixSchema.safeParse({ ...valid, latitude: 91 }).success).toBe(false);
    expect(locationFixSchema.safeParse({ ...valid, longitude: -181 }).success).toBe(false);
  });

  it('gives a client no way to name whose position this is', () => {
    const parsed = locationFixSchema.parse({ ...valid, courierId: 'someone-else' });
    expect(parsed).not.toHaveProperty('courierId');
  });

  it('takes a batch, because the offline case is the normal case', () => {
    const batch = Array.from({ length: LOCATION_BATCH_MAX }, () => valid);
    expect(locationReportSchema.safeParse({ fixes: batch }).success).toBe(true);
    expect(locationReportSchema.safeParse({ fixes: [...batch, valid] }).success).toBe(false);
    expect(locationReportSchema.safeParse({ fixes: [] }).success).toBe(false);
  });

  it('caps the queue below nothing a phone could not hold', () => {
    // Bounded, and comfortably more than one batch, so a flush makes progress.
    expect(LOCATION_QUEUE_MAX).toBeGreaterThan(LOCATION_BATCH_MAX);
  });
});

describe('the rooms and events tracking rides on', () => {
  it('publishes a position to one order, not to a branch', () => {
    expect(orderRoom('order-1')).toBe('order:order-1');
    expect(orderRoom('order-1')).not.toBe(orderRoom('order-2'));
  });

  it('names the three things a tracking client listens for', () => {
    expect(WS_EVENTS.DRIVER_LOCATION_UPDATED).toBe('driver.location.updated');
    expect(WS_EVENTS.DELIVERY_TRACKING_STARTED).toBe('delivery.tracking.started');
    expect(WS_EVENTS.DELIVERY_TRACKING_STOPPED).toBe('delivery.tracking.stopped');
  });
});
