/**
 * Routes, distances and arrival times.
 *
 * This file is the companion to `tracking-rules`, and it inherits that file's
 * third rule - not knowing is a legitimate answer and must be shown as one -
 * because an ETA is the single easiest thing in this system to fake convincingly.
 * Every function here exists to make the honest answer the easy one to render.
 *
 * Three guarantees:
 *
 * A route is a *measurement with a time on it*, exactly like a GPS fix. It was
 * computed from one origin at one instant, and it begins going out of date
 * immediately: the traffic it priced is changing, and the driver has moved off
 * the origin it started from. So a route carries `computedAt`, and callers ask
 * `isRouteFresh` before presenting it. There is no interpolation and no
 * extrapolation beyond the plain subtraction in `remainingSeconds`.
 *
 * An ETA that could not be computed is absent, never estimated. There is no
 * straight-line fallback, no average-speed guess, no "about 20 minutes" when the
 * Directions call failed. `RouteUnavailable` carries the reason so the caller
 * can say something true instead, and every client treats a null route as "no
 * ETA to show" rather than a prompt to invent one. A customer told 10 minutes
 * who waits 40 is worse off than a customer told nothing.
 *
 * Coordinates are validated before they are used, and a default is not a
 * location. `(0, 0)` is a point in the Atlantic that means "nobody set this
 * field"; it passes a range check and would route a driver to the Gulf of
 * Guinea. `isServiceableCoordinate` rejects it, along with anything outside the
 * country this business delivers in, so a missing coordinate surfaces as an
 * error a human can act on rather than a pin in the ocean.
 */

import { distanceMeters } from './catalog-rules.js';
import { type Coordinates } from './schemas/common.js';

/* ------------------------------ coordinates -------------------------------- */

/**
 * The bounding box of the Kingdom of Saudi Arabia, generously drawn.
 *
 * A bounding box is a crude shape for a country with a coastline, and that is
 * deliberate: this is not a coverage check. Coverage is a per-branch radius
 * decided in `catalog-rules`, and it is both stricter and the business's to set.
 * This box answers a different and much blunter question - is this coordinate a
 * real place in the country we operate in, or is it a bug? It is sized to admit
 * every address the business could plausibly serve and to reject the handful of
 * values that mean something has gone wrong upstream.
 */
export const SERVICE_AREA_BOUNDS = {
  minLatitude: 15.5,
  maxLatitude: 32.5,
  minLongitude: 34.0,
  maxLongitude: 56.5,
} as const;

/**
 * Null island: what a client emits when it has no coordinates at all.
 *
 * An unset float column, a failed `parseFloat` and a zero-initialised struct all
 * produce this, and it sits inside the valid range for a latitude/longitude
 * pair, which is exactly why a range check does not catch it.
 *
 * It is listed separately from the bounding box below rather than left to it
 * because it is a different diagnosis. The half-zeroed variants - a latitude
 * that survived next to a longitude that did not - need no entry here: they land
 * far outside the service area and the box rejects them, which is the right
 * answer for a coordinate that is merely wrong rather than absent.
 */
const NULL_ISLAND: Coordinates = { latitude: 0, longitude: 0 };

/**
 * How close to null island still counts as null island.
 *
 * A kilometre, because a float that lost precision rather than its whole value
 * lands near the origin rather than exactly on it, and there is no real address
 * within a thousand kilometres of that point to protect.
 */
const PLACEHOLDER_TOLERANCE_METERS = 1_000;

export type CoordinateVerdict =
  | { valid: true }
  | {
      valid: false;
      reason: 'not_finite' | 'out_of_range' | 'placeholder' | 'outside_service_area';
    };

/**
 * Whether a coordinate pair is safe to route to or draw a pin on.
 *
 * Returns a reason rather than a boolean because the four failures want four
 * different sentences on screen. "This address has no location saved" sends
 * someone to fix the address; "this address is outside the area we deliver to"
 * is a different conversation entirely; and a non-finite number is a bug report.
 * Collapsing them into `false` would force every caller to say "invalid
 * location", which tells the person reading it nothing they can act on.
 */
export function validateCoordinate(point: Coordinates): CoordinateVerdict {
  const { latitude, longitude } = point;

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { valid: false, reason: 'not_finite' };
  }

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { valid: false, reason: 'out_of_range' };
  }

  // Checked before the service area, because a placeholder is a different
  // problem from a real address in the wrong country and deserves its own
  // message. (0,0) would fail both; the caller should hear the useful one.
  if (distanceMeters(NULL_ISLAND, point) <= PLACEHOLDER_TOLERANCE_METERS) {
    return { valid: false, reason: 'placeholder' };
  }

  if (
    latitude < SERVICE_AREA_BOUNDS.minLatitude ||
    latitude > SERVICE_AREA_BOUNDS.maxLatitude ||
    longitude < SERVICE_AREA_BOUNDS.minLongitude ||
    longitude > SERVICE_AREA_BOUNDS.maxLongitude
  ) {
    return { valid: false, reason: 'outside_service_area' };
  }

  return { valid: true };
}

/** The common case, when the caller has already decided what to say on failure. */
export function isServiceableCoordinate(point: Coordinates): boolean {
  return validateCoordinate(point).valid;
}

/* --------------------------------- freshness -------------------------------- */

/**
 * How long a computed route may be presented as current.
 *
 * Sixty seconds, which is deliberately close to the driver's heartbeat in
 * `tracking-rules`: a route is only as current as the position it started from,
 * so there is no point treating it as fresher than the fixes feeding it. Past
 * this the ETA is recomputed, or - if it cannot be - hidden.
 */
export const ROUTE_FRESH_FOR_MS = 60_000;

/**
 * The oldest driver fix this system will route *from*.
 *
 * Longer than `LOCATION_STALE_AFTER_MS`, and the gap between the two numbers is
 * intentional. At ninety seconds a position stops being presented as live - the
 * map says "آخر تحديث منذ دقيقة" instead of implying the driver is there now.
 * But a ninety-second-old fix is still a perfectly good *starting point* for a
 * fifteen-minute drive, so throwing the route away then would delete useful
 * information to no benefit. Five minutes is where that stops being true: a
 * driver can cover two kilometres in it, and a route from there would price a
 * journey they are no longer on.
 *
 * "Do not use stale coordinates unnecessarily" cuts both ways, and this is the
 * line between the two kinds of unnecessary.
 */
export const ROUTE_ORIGIN_MAX_AGE_MS = 5 * 60_000;

export function isRouteFresh(params: {
  computedAt: Date;
  now: Date;
  freshForMs?: number;
}): boolean {
  const { computedAt, now, freshForMs = ROUTE_FRESH_FOR_MS } = params;
  const ageMs = now.getTime() - computedAt.getTime();
  return ageMs >= 0 && ageMs <= freshForMs;
}

/** Whether a fix is recent enough to be the origin of a route at all. */
export function isUsableRouteOrigin(params: {
  recordedAt: Date;
  now: Date;
  maxAgeMs?: number;
}): boolean {
  const { recordedAt, now, maxAgeMs = ROUTE_ORIGIN_MAX_AGE_MS } = params;
  const ageMs = now.getTime() - recordedAt.getTime();
  return ageMs >= 0 && ageMs <= maxAgeMs;
}

/* ----------------------------------- route ---------------------------------- */

/**
 * Why there is no route to show.
 *
 * Every one of these is a state the system genuinely reaches, and each maps to a
 * different sentence. They exist so that "no ETA" is never silent: the caller
 * always knows whether to blame a missing address, a quiet handset, or Google.
 */
export type RouteUnavailableReason =
  /** The order has no delivery coordinates, or they failed validation. */
  | 'no_destination'
  /** No fix has arrived for this driver yet. */
  | 'no_origin'
  /** The newest fix is older than `ROUTE_ORIGIN_MAX_AGE_MS`. */
  | 'origin_stale'
  /** The provider was asked and could not answer: network, quota, 5xx. */
  | 'provider_unavailable'
  /** The provider answered, and its answer was that there is no road route. */
  | 'no_route_found'
  /** Routing is switched off, or no API key is configured for this deployment. */
  | 'not_configured';

/**
 * A road route from the driver to the door.
 *
 * `durationSeconds` is the provider's estimate for the whole journey as measured
 * at `computedAt`, not a remaining time - remaining time is a function of the
 * clock and is derived by `remainingSeconds`, so that two clients reading the
 * same route a minute apart show different countdowns from the same data rather
 * than the same stale number.
 *
 * `points` is the drawn line, already decoded. Clients receive coordinates and
 * never an encoded polyline, so no client needs a decoder and no client can
 * disagree with another about how to read one.
 */
export type RouteDto = {
  /** Metres along the road, not as the crow flies. */
  distanceMeters: number;
  /** Seconds for the whole journey, as estimated at `computedAt`. */
  durationSeconds: number;
  /** The line to draw. At least two points: the origin and the destination. */
  points: Coordinates[];
  /** When the provider priced this journey, ISO-8601 with an offset. */
  computedAt: string;
  /** When the fix this route started from was taken on the device. */
  originRecordedAt: string;
};

/**
 * The route, or the reason there isn't one. Never a guess.
 *
 * A discriminated union rather than a nullable `RouteDto` with a sibling error
 * field, because the union makes the dishonest state unrepresentable: there is
 * no value of this type that carries both an ETA and a failure, and none that
 * carries neither.
 */
export type RouteResult =
  { available: true; route: RouteDto } | { available: false; reason: RouteUnavailableReason };

/**
 * Seconds still to go, from a route and the current time.
 *
 * Plain subtraction against the route's own clock. A route computed 40 seconds
 * ago with a 10-minute duration has 9m20s left, because 40 seconds have in fact
 * passed - that is arithmetic, not estimation, and it is the one derivation this
 * file permits.
 *
 * Floors at zero rather than going negative. A route whose time is used up means
 * the driver should be arriving, which clients render as "يوشك على الوصول"; a
 * negative countdown would be a clock bug on display.
 *
 * Returns null when the route is no longer fresh, which is the important case.
 * The alternative - counting down from a four-minute-old route - produces a
 * number that looks live, moves like it is live, and is wrong, which is the
 * precise failure this whole file exists to prevent.
 */
export function remainingSeconds(params: {
  route: Pick<RouteDto, 'durationSeconds' | 'computedAt'>;
  now: Date;
  freshForMs?: number;
}): number | null {
  const { route, now, freshForMs } = params;
  const computedAt = new Date(route.computedAt);

  if (!isRouteFresh({ computedAt, now, freshForMs })) return null;

  const elapsedSeconds = (now.getTime() - computedAt.getTime()) / 1000;
  return Math.max(0, Math.round(route.durationSeconds - elapsedSeconds));
}

/**
 * The clock time the driver is expected at the door, or null.
 *
 * Derived from the same subtraction, so it can never disagree with the countdown
 * shown next to it.
 */
export function arrivalAt(params: {
  route: Pick<RouteDto, 'durationSeconds' | 'computedAt'>;
  now: Date;
  freshForMs?: number;
}): Date | null {
  const remaining = remainingSeconds(params);
  if (remaining === null) return null;
  return new Date(params.now.getTime() + remaining * 1000);
}

/**
 * Below this, stop counting seconds and say the driver is arriving.
 *
 * Ninety seconds of Directions estimate is inside the provider's own error bar,
 * and a countdown that precise invites a customer to watch it rather than
 * believe it.
 */
export const ARRIVING_WITHIN_SECONDS = 90;

export function isArriving(remaining: number | null): boolean {
  return remaining !== null && remaining <= ARRIVING_WITHIN_SECONDS;
}

/* -------------------------------- throttling -------------------------------- */

/**
 * The smallest gap between two Directions calls for one order.
 *
 * This is a cost control, and an unusually direct one: the provider bills per
 * call, a delivery lasts about twenty minutes, and fixes arrive every fifteen
 * seconds. Recomputing on each fix would be eighty calls per order. At thirty
 * seconds it is forty, and the ETA is still well inside its own freshness
 * window, so the customer sees no difference.
 */
export const ROUTE_RECOMPUTE_INTERVAL_MS = 30_000;

/**
 * How far the driver must move before a route is worth repricing early.
 *
 * The interval above is a floor on frequency; this is the exception to it. A
 * driver who has just turned off the main road has invalidated the shape of the
 * drawn line, not merely its timing, and waiting out the interval would leave a
 * visibly wrong route on the customer's map. Two hundred metres is far enough to
 * mean a real turn rather than GPS jitter at a traffic light.
 */
export const ROUTE_RECOMPUTE_DISTANCE_METERS = 200;

/**
 * Whether to spend a Directions call.
 *
 * Shared by the API's cache and its tests for the same reason `shouldReportFix`
 * is shared: "we should have repriced here" becomes checkable rather than
 * arguable. Pure, with the clock and both positions passed in.
 */
export function shouldRecomputeRoute(params: {
  /** The route currently held for this order, if any. */
  cached: { computedAt: Date; origin: Coordinates } | null;
  origin: Coordinates;
  now: Date;
  intervalMs?: number;
  distanceMeters?: number;
}): boolean {
  const {
    cached,
    origin,
    now,
    intervalMs = ROUTE_RECOMPUTE_INTERVAL_MS,
    distanceMeters: threshold = ROUTE_RECOMPUTE_DISTANCE_METERS,
  } = params;

  if (cached === null) return true;

  const elapsedMs = now.getTime() - cached.computedAt.getTime();
  if (elapsedMs >= intervalMs) return true;

  return distanceMeters(cached.origin, origin) >= threshold;
}
