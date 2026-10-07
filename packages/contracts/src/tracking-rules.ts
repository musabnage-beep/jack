/**
 * Live driver location.
 *
 * Three rules hold this feature together, and every constant and predicate below
 * exists to serve one of them.
 *
 * The first is that tracking has a *window*, not a switch. A driver's phone is
 * not a fleet tracker: it reports where they are only while they are carrying a
 * customer's order to a door, and the moment that order is delivered, failed,
 * cancelled or taken off them, the window closes and the customer's map stops.
 * `isTrackingActive` is the only place that window is defined, so no screen and
 * no endpoint can quietly widen it.
 *
 * The second is that a fix is evidence with a time on it, not a current value. A
 * phone that spent four minutes in a basement uploads four minutes of real,
 * correctly-timestamped history the moment it finds signal, and some of it may
 * arrive out of order or after a newer fix taken on the pavement outside. The
 * server therefore compares `recordedAt` - when the GPS chip saw it - and never
 * arrival time, and `isNewerFix` is what stops a stale packet from dragging a
 * driver backwards across the map.
 *
 * The third is that not knowing is a legitimate answer and must be shown as one.
 * There is no interpolation here, no last-known-position-as-current, no dead
 * reckoning between two fixes. When the last fix is old, the customer is told
 * how old it is; they are never shown a marker implying a driver is somewhere
 * the phone has not said they are.
 *
 * Everything is pure, so the API, the dashboards and this package's own tests
 * share one definition, and the Flutter clients mirror these numbers rather than
 * inventing their own.
 */

import { distanceMeters } from './catalog-rules.js';
import { type OrderStatus } from './enums.js';
import { type Coordinates } from './schemas/common.js';

/**
 * The statuses during which a driver's position is anybody's business.
 *
 * `out_for_delivery` is the moment the goods leave the branch with a named
 * driver aboard, which is the first point at which their position tells the
 * customer anything true about their order. `arrived` is the same journey one
 * step later - the driver is at the kerb looking for the building - and dropping
 * the map there would blank it exactly when it is most useful.
 *
 * Everything before `out_for_delivery` is deliberately excluded. A driver at the
 * counter, or riding to the branch to collect, is at work but is not yet
 * carrying this customer's order, and broadcasting their position then would be
 * tracking a person rather than a delivery.
 */
export const TRACKING_STATUSES: readonly OrderStatus[] = ['out_for_delivery', 'arrived'];

/**
 * Whether an order is in its tracking window.
 *
 * Read as a whitelist and never as "not terminal", because the difference is the
 * whole guarantee. `delivery_failed` is not terminal - the branch may retry it -
 * and a customer whose delivery failed must still stop seeing the driver.
 */
export function isTrackingActive(status: OrderStatus): boolean {
  return TRACKING_STATUSES.includes(status);
}

/* -------------------------------- sampling -------------------------------- */

/**
 * How often the driver's phone takes a fix, and how far it must have moved
 * before that fix is worth sending.
 *
 * Both together, not either alone. The interval alone would upload the same
 * coordinate two hundred times while a driver waits at a level crossing; the
 * distance alone would go silent for a driver stuck in traffic, and silence is
 * indistinguishable from a dead phone. So a fix is sent when it is far enough
 * from the last one *or* when enough time has passed to prove the phone is still
 * awake - see `shouldReportFix`.
 *
 * Fifteen seconds and fifty metres are chosen for a city motorbike: at 40 km/h
 * that is a report roughly every 150 metres, which draws a smooth enough line on
 * a customer's map without waking the GPS chip continuously.
 */
export const LOCATION_SAMPLE_INTERVAL_MS = 15_000;
export const LOCATION_DISTANCE_THRESHOLD_METERS = 50;

/**
 * The heartbeat floor. A driver sitting still still reports this often, so that
 * "not moving" and "not reporting" never look the same on a dashboard.
 */
export const LOCATION_HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * Whether a new fix is worth spending a radio on.
 *
 * Pure, and shared: the driver app decides with it, and the API's tests assert
 * against the same function, so "the app should have sent this" is a claim that
 * can be checked rather than argued about. The distance is the same haversine
 * that decides delivery coverage, for the same reason - it is cheap enough to
 * run on a phone that is deciding whether to open a radio.
 *
 * The first fix of a delivery is always sent. A driver who has not reported at
 * all is the one case where the customer has nothing at all to look at.
 */
export function shouldReportFix(params: {
  last: { at: Date; coordinates: Coordinates } | null;
  next: { at: Date; coordinates: Coordinates };
  distanceThresholdMeters?: number;
  heartbeatIntervalMs?: number;
}): boolean {
  const {
    last,
    next,
    distanceThresholdMeters = LOCATION_DISTANCE_THRESHOLD_METERS,
    heartbeatIntervalMs = LOCATION_HEARTBEAT_INTERVAL_MS,
  } = params;

  if (last === null) return true;

  const elapsedMs = next.at.getTime() - last.at.getTime();
  if (elapsedMs >= heartbeatIntervalMs) return true;

  return distanceMeters(last.coordinates, next.coordinates) >= distanceThresholdMeters;
}

/* --------------------------------- freshness ------------------------------- */

/**
 * How long a fix stays believable.
 *
 * Ninety seconds is six missed samples. Past it the app stops implying the
 * marker is where the driver is now and starts saying how old it is instead -
 * "آخر تحديث منذ دقيقتين" - which is both honest and, for someone waiting at a
 * door, considerably more useful than a confident lie.
 *
 * Note how much shorter this is than `DRIVER_STALE_AFTER_MS` in `driver-rules`.
 * They measure different things: that one asks whether a driver is still on
 * shift at all and can afford to be patient, this one asks whether a dot on a
 * moving map is still true, and a dot goes wrong in seconds.
 */
export const LOCATION_STALE_AFTER_MS = 90_000;

export function locationAgeMs(params: { recordedAt: Date; now: Date }): number {
  return Math.max(0, params.now.getTime() - params.recordedAt.getTime());
}

export function isLocationStale(params: {
  recordedAt: Date;
  now: Date;
  staleAfterMs?: number;
}): boolean {
  const { staleAfterMs = LOCATION_STALE_AFTER_MS } = params;
  return locationAgeMs(params) > staleAfterMs;
}

/* --------------------------------- ordering -------------------------------- */

/**
 * Whether an arriving fix actually describes a later moment than the one already
 * stored.
 *
 * This is the stale-packet guard, and it is the reason last-known-location is
 * written with a compare rather than an overwrite. Two things routinely deliver
 * fixes out of order: a phone flushing a queue it built in a tunnel, and a
 * retry of a request whose response was lost. Both are correct behaviour by the
 * client, and both would, with a naive `UPDATE`, teleport the driver back to
 * where they were four minutes ago.
 *
 * Equal timestamps are not newer. That makes a replayed upload idempotent rather
 * than a coin toss between two fixes claiming the same instant.
 */
export function isNewerFix(params: { incomingAt: Date; storedAt: Date | null }): boolean {
  const { incomingAt, storedAt } = params;
  if (storedAt === null) return true;
  return incomingAt.getTime() > storedAt.getTime();
}

/* -------------------------------- validation ------------------------------- */

/**
 * The oldest fix the server will still record.
 *
 * Six hours is far longer than any queue this app builds, and that is the point:
 * the bound exists to reject a clock that is wrong by days or a client replaying
 * yesterday's file, not to throw away a genuine tunnel. A rejected fix is
 * dropped, never clamped to "now" - stamping a made-up time on a real
 * measurement is exactly the invention this feature must not commit.
 */
export const LOCATION_MAX_AGE_MS = 6 * 60 * 60_000;

/**
 * How far into the future a fix's timestamp may sit before it is nonsense.
 *
 * Phone clocks drift and some drift forward. Two minutes tolerates that; beyond
 * it the timestamp cannot be trusted for ordering, which is the one job it has.
 */
export const LOCATION_FUTURE_SKEW_MS = 2 * 60_000;

export type FixVerdict = { accepted: true } | { accepted: false; reason: 'too_old' | 'in_future' };

/**
 * Whether a fix's own timestamp is usable at all.
 *
 * Separate from `isNewerFix` because the questions differ: this one asks whether
 * the measurement is meaningful, that one asks whether it is the latest. A fix
 * can fail here and still be the only one the server has.
 */
export function acceptFixTimestamp(params: {
  recordedAt: Date;
  now: Date;
  maxAgeMs?: number;
  futureSkewMs?: number;
}): FixVerdict {
  const {
    recordedAt,
    now,
    maxAgeMs = LOCATION_MAX_AGE_MS,
    futureSkewMs = LOCATION_FUTURE_SKEW_MS,
  } = params;

  const offsetMs = now.getTime() - recordedAt.getTime();
  if (offsetMs < -futureSkewMs) return { accepted: false, reason: 'in_future' };
  if (offsetMs > maxAgeMs) return { accepted: false, reason: 'too_old' };
  return { accepted: true };
}

/* ---------------------------- offline and retention ------------------------ */

/**
 * The cap on the queue a phone with no signal builds up.
 *
 * Bounded because an unbounded one is a slow memory leak on the cheapest device
 * in the fleet. Six hundred fixes is well over two hours of continuous sampling,
 * which outlasts any plausible dead spot; past it the *oldest* entries are
 * dropped, because the newest are what a waiting customer needs and a driver's
 * route through a tunnel three hours ago is of interest to nobody.
 */
export const LOCATION_QUEUE_MAX = 600;

/** The most fixes one upload may carry, so a flushed queue arrives in chunks. */
export const LOCATION_BATCH_MAX = 100;

/**
 * How long the breadcrumb trail of a delivery is kept.
 *
 * Seven days covers the only real use for it - a customer disputing that an
 * order ever reached their street, and a branch manager answering them. Past
 * that it is a record of where a named employee was at a given minute, which is
 * not something this business has a reason to hold, so a scheduled sweep deletes
 * it. Last-known-location is separate and is overwritten rather than
 * accumulated.
 */
export const LOCATION_HISTORY_RETENTION_DAYS = 7;
