import { z } from 'zod';

import { coordinatesSchema, type Coordinates } from './common.js';
import { LOCATION_BATCH_MAX, LOCATION_STALE_AFTER_MS } from '../tracking-rules.js';
import { type RouteResult } from '../routing-rules.js';

/* --------------------------------- reporting ------------------------------- */

/**
 * One reading from a phone's GPS chip.
 *
 * Note what the client does not get to say. There is no `courierId` and no
 * `driverId`: which driver this is comes from the session, exactly as it does
 * for every other driver endpoint, and a field here would be an invitation to
 * post someone else's position. There is no `orderId` either - that is in the
 * path, and the server checks the order is this driver's and is in its tracking
 * window before a row is written.
 *
 * `recordedAt` is when the chip took the reading, not when the request was sent,
 * and it is mandatory. It is the whole basis for ordering fixes that arrive out
 * of order after a dead spot, so a fix without one could not be placed in the
 * trail at all. The server never substitutes its own clock for a missing value.
 *
 * The three optional fields are optional because the platform genuinely may not
 * know them. A stationary phone reports no heading; a cold fix reports no speed.
 * They are `nullable` rather than defaulted for the same reason `recordedAt` is
 * required: "unknown" is a fact, and zero is a different, false one - a heading
 * of 0 means due north.
 */
export const locationFixSchema = coordinatesSchema.extend({
  /** Radius of 68% confidence, in metres, as the platform reports it. */
  accuracy: z.number().nonnegative().max(100_000).nullable().optional(),
  /** Ground speed in metres per second. Null when the platform cannot tell. */
  speed: z.number().nonnegative().max(200).nullable().optional(),
  /** Degrees clockwise from true north. Null when the device is not moving. */
  heading: z.number().min(0).max(360).nullable().optional(),
  /** When the fix was taken on the device, ISO-8601 with an offset. */
  recordedAt: z.string().datetime({ offset: true }),
});
export type LocationFixInput = z.infer<typeof locationFixSchema>;

/**
 * An upload of one or more fixes for one order.
 *
 * A batch rather than a single fix, because the offline case is the normal case.
 * A phone that lost signal on a flyover has four minutes of real, correctly
 * timestamped readings to hand over the moment it reconnects, and forcing it to
 * send them one request at a time would make the reconnection itself the slowest
 * part of catching up.
 *
 * The array is capped so that a queue which grew during a long outage arrives in
 * chunks the server can accept or reject whole. Fixes need not be sorted and may
 * repeat: the server orders them by `recordedAt` and keeps the newest, so a
 * retried upload writes the same trail rather than a different one.
 */
export const locationReportSchema = z.object({
  fixes: z.array(locationFixSchema).min(1).max(LOCATION_BATCH_MAX),
});
export type LocationReportInput = z.infer<typeof locationReportSchema>;

/**
 * What the server made of an upload.
 *
 * `accepted` may be fewer than the fixes sent, and that is not an error. Some
 * will have been older than the position already on file - a queue flushing
 * behind a fix taken on the pavement outside - and dropping those is the
 * stale-packet guard doing its job. The driver app reports nothing to the driver
 * about this; it exists so the app knows the batch landed and can clear it.
 */
export type LocationReportResult = {
  accepted: number;
  /** Rejected as older than what is stored, or as an unusable timestamp. */
  discarded: number;
  /** False once the order has left its tracking window. The app stops sampling. */
  trackingActive: boolean;
};

/* ---------------------------------- reading -------------------------------- */

/**
 * A driver's position as anyone else is allowed to see it.
 *
 * Deliberately not the row that was written. There is no accuracy figure and no
 * device detail, because a customer map does not improve by showing them, and
 * the fields a reader does get are the ones a map needs: where, which way, and -
 * the important one - when.
 *
 * `recordedAt` is present on every read and is never omitted or refreshed to
 * "now". The client computes the age from it and shows "آخر تحديث منذ ..." once
 * it exceeds `staleAfterMs`, rather than drawing a marker that implies the
 * driver is there at this moment. A stale position is still worth showing; a
 * stale position presented as live is not.
 */
export type DriverLocationDto = {
  latitude: number;
  longitude: number;
  /** Degrees clockwise from true north, for rotating the marker. Null if unknown. */
  heading: number | null;
  /** Metres per second. Null if the platform did not report it. */
  speed: number | null;
  recordedAt: string;
};

/**
 * Everything a tracking view needs, including the answer "not right now".
 *
 * One shape for both the live socket event and the REST read the client does on
 * open, so a screen that reconnects mid-delivery renders from the same fields it
 * was already using.
 *
 * `isTracking` is the server's word on whether the window is open, and it is not
 * derivable from `location` being present: a delivered order keeps its last
 * position in the database and must still stop the customer's map. When it is
 * false, `location` is null - the API does not send a final position with the
 * flag turned off and trust the client to hide it.
 */
export type OrderTrackingDto = {
  orderId: string;
  /** False before dispatch and from delivery onward. The map is hidden. */
  isTracking: boolean;
  /** The driver's own first name, for "محمد في الطريق إليك". Null if untracked. */
  driverName: string | null;
  location: DriverLocationDto | null;
  /**
   * Where the order is going, so a map can draw the other end of the journey.
   *
   * Null for a pickup order, and null for a delivery order whose address
   * snapshot failed coordinate validation - the API would rather send nothing
   * than a destination the client would pin in the Atlantic. A client that gets
   * null here shows the driver without a destination and says why; it does not
   * substitute the branch, the city centre, or a zero.
   */
  destination: Coordinates | null;
  /**
   * The road route from the driver's last fix to that destination, or the reason
   * there is none.
   *
   * Always present as a discriminated result and never merely absent, so a
   * client can tell "we could not price this journey" apart from "we have not
   * tried yet" - and so no client is ever left with a gap it might fill with an
   * estimate of its own.
   */
  route: RouteResult;
  /**
   * How old a fix may be before the client must present it as a last-known
   * position rather than a live one. Sent so the rule lives in one place.
   */
  staleAfterMs: number;
};

export const DEFAULT_TRACKING_STALE_AFTER_MS = LOCATION_STALE_AFTER_MS;
