import { describe, expect, it } from 'vitest';

import {
  ARRIVING_WITHIN_SECONDS,
  ROUTE_FRESH_FOR_MS,
  ROUTE_ORIGIN_MAX_AGE_MS,
  ROUTE_RECOMPUTE_DISTANCE_METERS,
  ROUTE_RECOMPUTE_INTERVAL_MS,
  SERVICE_AREA_BOUNDS,
  arrivalAt,
  isArriving,
  isRouteFresh,
  isServiceableCoordinate,
  isUsableRouteOrigin,
  remainingSeconds,
  shouldRecomputeRoute,
  validateCoordinate,
} from '../routing-rules.js';
import { LOCATION_STALE_AFTER_MS } from '../tracking-rules.js';

const RIYADH = { latitude: 24.7136, longitude: 46.6753 };
const JEDDAH = { latitude: 21.4858, longitude: 39.1925 };

describe('a default is not a location', () => {
  it('accepts a real Saudi address', () => {
    expect(validateCoordinate(RIYADH)).toEqual({ valid: true });
    expect(isServiceableCoordinate(JEDDAH)).toBe(true);
  });

  it('rejects null island, which is what an unset column looks like', () => {
    // The whole point: (0,0) is a valid latitude and a valid longitude, so a
    // range check waves it through and the driver is sent to the Atlantic.
    expect(validateCoordinate({ latitude: 0, longitude: 0 })).toEqual({
      valid: false,
      reason: 'placeholder',
    });
  });

  it('rejects a float that lost its precision near the origin', () => {
    expect(validateCoordinate({ latitude: 0.001, longitude: 0.001 }).valid).toBe(false);
  });

  it('calls a placeholder a placeholder, not an out-of-area address', () => {
    // Both are true of (0,0). The caller needs to hear the one it can act on:
    // "this address has no location saved" sends someone to fix the address.
    const verdict = validateCoordinate({ latitude: 0, longitude: 0 });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.reason).toBe('placeholder');
  });

  it('rejects a half-zeroed pair as simply outside the area', () => {
    // A latitude that survived next to a longitude that did not. No special
    // case needed - it lands in the Indian Ocean and the box catches it.
    const verdict = validateCoordinate({ latitude: 24.7136, longitude: 0 });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.reason).toBe('outside_service_area');
  });

  it('rejects coordinates outside the country the business delivers in', () => {
    // London. A real place, and not one with a Jack Market branch.
    const verdict = validateCoordinate({ latitude: 51.5072, longitude: -0.1276 });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.reason).toBe('outside_service_area');
  });

  it('rejects impossible numbers before anything else', () => {
    expect(validateCoordinate({ latitude: 91, longitude: 46 })).toEqual({
      valid: false,
      reason: 'out_of_range',
    });
    expect(validateCoordinate({ latitude: 24, longitude: 181 })).toEqual({
      valid: false,
      reason: 'out_of_range',
    });
  });

  it('rejects NaN, which is what a failed parse produces', () => {
    expect(validateCoordinate({ latitude: Number.NaN, longitude: 46.6 })).toEqual({
      valid: false,
      reason: 'not_finite',
    });
    expect(validateCoordinate({ latitude: 24.7, longitude: Number.POSITIVE_INFINITY })).toEqual({
      valid: false,
      reason: 'not_finite',
    });
  });

  it('admits every corner of the service area it claims to', () => {
    const { minLatitude, maxLatitude, minLongitude, maxLongitude } = SERVICE_AREA_BOUNDS;
    for (const latitude of [minLatitude, maxLatitude]) {
      for (const longitude of [minLongitude, maxLongitude]) {
        expect(isServiceableCoordinate({ latitude, longitude })).toBe(true);
      }
    }
  });
});

describe('a route is a measurement with a time on it', () => {
  const computedAt = new Date('2026-10-08T10:00:00.000Z');
  const route = { durationSeconds: 600, computedAt: computedAt.toISOString() };

  it('is fresh the moment it is computed', () => {
    expect(isRouteFresh({ computedAt, now: computedAt })).toBe(true);
  });

  it('stops being fresh once its window passes', () => {
    const now = new Date(computedAt.getTime() + ROUTE_FRESH_FOR_MS + 1);
    expect(isRouteFresh({ computedAt, now })).toBe(false);
  });

  it('treats a route computed in the future as not fresh', () => {
    // A clock disagreement, not a route. Counting down from it would produce a
    // number larger than the journey itself.
    const now = new Date(computedAt.getTime() - 5_000);
    expect(isRouteFresh({ computedAt, now })).toBe(false);
  });

  it('counts down by the time that has actually passed', () => {
    const now = new Date(computedAt.getTime() + 40_000);
    // Plain subtraction against the route's own clock: arithmetic, not a guess.
    expect(remainingSeconds({ route, now })).toBe(560);
  });

  it('floors at zero rather than showing a negative countdown', () => {
    const now = new Date(computedAt.getTime() + 30_000);
    const used = { durationSeconds: 10, computedAt: route.computedAt };
    expect(remainingSeconds({ route: used, now })).toBe(0);
  });

  it('returns nothing at all once the route is stale', () => {
    // The failure this file exists to prevent: a four-minute-old route still
    // counting down looks live, moves like it is live, and is wrong.
    const now = new Date(computedAt.getTime() + 4 * 60_000);
    expect(remainingSeconds({ route, now })).toBeNull();
    expect(arrivalAt({ route, now })).toBeNull();
  });

  it('gives an arrival clock time that agrees with its own countdown', () => {
    const now = new Date(computedAt.getTime() + 20_000);
    const remaining = remainingSeconds({ route, now });
    const arrival = arrivalAt({ route, now });
    expect(remaining).not.toBeNull();
    expect(arrival).not.toBeNull();
    // The two are shown side by side, so they must come from one subtraction.
    expect(arrival?.getTime()).toBe(now.getTime() + (remaining ?? 0) * 1000);
  });

  it('says "arriving" instead of counting seconds at the door', () => {
    expect(isArriving(ARRIVING_WITHIN_SECONDS)).toBe(true);
    expect(isArriving(ARRIVING_WITHIN_SECONDS + 1)).toBe(false);
    expect(isArriving(0)).toBe(true);
  });

  it('does not call a missing ETA "arriving"', () => {
    // null means "we could not price this journey". Rendering that as
    // "يوشك على الوصول" would be inventing the one thing we do not know.
    expect(isArriving(null)).toBe(false);
  });
});

describe('what a route may start from', () => {
  const now = new Date('2026-10-08T10:00:00.000Z');

  it('routes from a fix taken just now', () => {
    expect(isUsableRouteOrigin({ recordedAt: now, now })).toBe(true);
  });

  it('still routes from a fix too old to draw as live', () => {
    // The gap between the two numbers is the point. At this age the map stops
    // claiming the driver is there now, but it is a fine start for a long drive,
    // so discarding the route here would delete information for no benefit.
    const recordedAt = new Date(now.getTime() - LOCATION_STALE_AFTER_MS - 1_000);
    expect(isUsableRouteOrigin({ recordedAt, now })).toBe(true);
  });

  it('refuses a fix old enough that the driver has left the journey it prices', () => {
    const recordedAt = new Date(now.getTime() - ROUTE_ORIGIN_MAX_AGE_MS - 1);
    expect(isUsableRouteOrigin({ recordedAt, now })).toBe(false);
  });

  it('keeps the origin bound looser than the live-marker bound', () => {
    expect(ROUTE_ORIGIN_MAX_AGE_MS).toBeGreaterThan(LOCATION_STALE_AFTER_MS);
  });
});

describe('spending a Directions call', () => {
  const now = new Date('2026-10-08T10:00:00.000Z');

  it('always prices the first route of a delivery', () => {
    expect(shouldRecomputeRoute({ cached: null, origin: RIYADH, now })).toBe(true);
  });

  it('does not re-price on every fix, because the provider bills per call', () => {
    const cached = { computedAt: new Date(now.getTime() - 15_000), origin: RIYADH };
    expect(shouldRecomputeRoute({ cached, origin: RIYADH, now })).toBe(false);
  });

  it('re-prices once the interval has passed', () => {
    const cached = {
      computedAt: new Date(now.getTime() - ROUTE_RECOMPUTE_INTERVAL_MS),
      origin: RIYADH,
    };
    expect(shouldRecomputeRoute({ cached, origin: RIYADH, now })).toBe(true);
  });

  it('re-prices early when the driver has actually turned off the road', () => {
    // The interval is a floor on frequency; a real turn invalidates the shape of
    // the drawn line, not just its timing, so waiting it out would leave a
    // visibly wrong route on the customer's map.
    const cached = { computedAt: new Date(now.getTime() - 5_000), origin: RIYADH };
    const moved = { latitude: RIYADH.latitude + 0.01, longitude: RIYADH.longitude };
    expect(shouldRecomputeRoute({ cached, origin: moved, now })).toBe(true);
  });

  it('ignores jitter at a traffic light', () => {
    const cached = { computedAt: new Date(now.getTime() - 5_000), origin: RIYADH };
    // Roughly ten metres: a stationary phone's GPS wandering, not a turn.
    const jitter = { latitude: RIYADH.latitude + 0.0001, longitude: RIYADH.longitude };
    expect(shouldRecomputeRoute({ cached, origin: jitter, now })).toBe(false);
  });

  it('keeps the recompute distance well above GPS noise', () => {
    expect(ROUTE_RECOMPUTE_DISTANCE_METERS).toBeGreaterThanOrEqual(100);
  });
});
