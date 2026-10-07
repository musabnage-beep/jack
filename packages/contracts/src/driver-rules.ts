/**
 * Driver availability.
 *
 * The rule this file exists to protect is short: the server owns a driver's
 * availability, and the driver app owns nothing but the request to change it.
 *
 * That distinction matters more here than anywhere else in the product, because
 * the mobile client is the least trustworthy report of a driver's real state. A
 * phone in a pocket with no signal is not off shift. An app killed by Android's
 * memory manager is not off shift. A request that timed out once is not off
 * shift. Only two things end a shift: the driver asking, and an administrator
 * deactivating the account. `lastActiveAt` is evidence, never a verdict - see
 * `isStale` below.
 *
 * Everything here is pure, so the same rules can be asserted in this package's
 * unit tests, applied by the API and used by the app to grey out a button
 * without any of the three having its own opinion.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';
import { type DriverAvailability } from './enums.js';

/**
 * What a driver may ask for. Note that neither of these names a state: the
 * driver asks to start or end a shift and the server decides what that means,
 * so an app that is out of date cannot put a driver into a state the store did
 * not agree to.
 */
export const DRIVER_SHIFT_ACTIONS = ['go_online', 'go_offline'] as const;
export type DriverShiftAction = (typeof DRIVER_SHIFT_ACTIONS)[number];

export type ShiftVerdict =
  { allowed: true; to: DriverAvailability } | { allowed: false; code: ErrorCode; message: string };

/**
 * Resolves a driver-initiated shift change.
 *
 * The one refusal worth reading twice is `busy` → `go_offline`. A driver with an
 * order in the car cannot simply disappear: the order would sit in
 * `courier_assigned` with nobody reporting on it, and the branch would have no
 * signal that anything was wrong. The way out of `busy` is to finish the
 * delivery or to report it failed - both of which release the driver back to
 * `online` automatically.
 *
 * Asking for a state that is already current succeeds rather than conflicts. A
 * driver who taps "go online" twice because the first tap's response was lost
 * has done nothing wrong, and answering 409 would strand a correct client.
 */
export function resolveShiftChange(params: {
  current: DriverAvailability;
  action: DriverShiftAction;
}): ShiftVerdict {
  const { current, action } = params;

  if (action === 'go_online') {
    if (current === 'busy') {
      // Already receiving work, and on the order the store expects.
      return { allowed: true, to: 'busy' };
    }
    return { allowed: true, to: 'online' };
  }

  if (current === 'busy') {
    return {
      allowed: false,
      code: ERROR_CODES.DRIVER_ON_ACTIVE_DELIVERY,
      message: 'Finish or report the delivery you are carrying before going off shift.',
    };
  }

  return { allowed: true, to: 'offline' };
}

/**
 * Whether a new delivery may be handed to a driver in this state.
 *
 * `online` only. `offline` is self-explanatory; `busy` is the business rule that
 * a driver carries one order at a time. If that ever changes, this function is
 * the single place that has to know.
 */
export function canReceiveAssignment(current: DriverAvailability): boolean {
  return current === 'online';
}

/** The state a driver enters when an order is assigned to them. */
export const AVAILABILITY_ON_ASSIGNMENT: DriverAvailability = 'busy';

/**
 * The state a driver returns to when the order leaves their hands - delivered,
 * failed, or cancelled underneath them.
 *
 * `online`, not `offline`. Finishing a delivery is not the end of a shift, and
 * dropping a driver off shift for completing work would mean re-tapping the
 * button after every order.
 */
export const AVAILABILITY_ON_RELEASE: DriverAvailability = 'online';

/**
 * How long a driver may be silent before the store should stop counting on them.
 *
 * Twelve minutes is four missed heartbeats at the app's three-minute interval,
 * which is long enough to survive a tunnel, a lift and a dead spot on a ring
 * road without any of them looking like a driver who has gone home.
 */
export const DRIVER_HEARTBEAT_INTERVAL_MS = 3 * 60_000;
export const DRIVER_STALE_AFTER_MS = 12 * 60_000;

/**
 * Whether a driver has stopped reporting in.
 *
 * This deliberately does not change anyone's availability, and nothing in the
 * API calls it to write a row. It answers a question the dispatch screen asks -
 * "should I really give this one the next order?" - and leaves the decision with
 * the employee, who can see the driver and the phone and the weather.
 *
 * A driver who has never sent a heartbeat is not stale. They may have gone on
 * shift eight seconds ago.
 */
export function isStale(params: {
  lastActiveAt: Date | null;
  now: Date;
  staleAfterMs?: number;
}): boolean {
  const { lastActiveAt, now, staleAfterMs = DRIVER_STALE_AFTER_MS } = params;
  if (lastActiveAt === null) return false;
  return now.getTime() - lastActiveAt.getTime() > staleAfterMs;
}
