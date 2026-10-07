/**
 * Who may be handed which order.
 *
 * Every check the brief asks the backend to make - driver active, driver
 * authorised for the branch, driver available, order eligible, order not
 * cancelled, order not delivered, no conflicting assignment - is one branch of
 * `resolveAssignment`. They live here, pure, rather than inline in the service
 * for two reasons.
 *
 * The first is that the Employee Dashboard has to grey out a driver *before* the
 * dispatcher clicks, and the only way it can do that without a second opinion is
 * to run the same function the server will run. A dashboard that offered a
 * driver the server then refused would train people to click twice.
 *
 * The second is that these are the rules most expensive to get wrong and least
 * convenient to exercise against a database. A pure function over plain records
 * can be asserted exhaustively in milliseconds, including the combinations - an
 * inactive driver who is also on another branch, a busy driver on a cancelled
 * order - that a fixture-driven test would never think to build.
 *
 * What is emphatically *not* here is the race. No pure function can decide
 * whether two dispatchers clicked at once; that is settled by a row lock in the
 * API, and `ORDER_ALREADY_ASSIGNED` is what the loser is told afterwards.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';
import { COURIER_REASSIGNABLE_STATUSES } from './order-state-machine.js';
import { canReceiveAssignment } from './driver-rules.js';
import type { DriverAvailability, FulfillmentType, OrderStatus } from './enums.js';

/** The order, reduced to the four facts that decide whether it can be dispatched. */
export type AssignableOrder = {
  status: OrderStatus;
  branchId: string;
  fulfillmentType: FulfillmentType;
  /** The courier already on the delivery leg, if any. */
  currentCourierId: string | null;
};

/**
 * The courier, reduced likewise.
 *
 * `hasLogin` carries more weight than its name suggests. A courier row without a
 * user account is an external company's rider: they have no app, no shift and no
 * availability for us to consult, and branches have dispatched to them that way
 * since before the Driver App existed. Demanding they "go online" first would
 * break those branches, so availability is only consulted when there is somebody
 * holding a phone to consult it about.
 */
export type AssignableCourier = {
  id: string;
  branchId: string;
  isActive: boolean;
  hasLogin: boolean;
  availability: DriverAvailability;
};

export type AssignmentVerdict =
  { allowed: true } | { allowed: false; code: ErrorCode; message: string };

/** First assignment, or taking it off one driver and giving it to another. */
export type AssignmentIntent = 'assign' | 'reassign';

/** The statuses from which a first assignment is legal. */
const ASSIGNABLE_FROM: readonly OrderStatus[] = ['delivery_requested'];

function refuse(code: ErrorCode, message: string): AssignmentVerdict {
  return { allowed: false, code, message };
}

/**
 * The whole of the dispatch rule, in the order a human would check it.
 *
 * Order first, then driver. An employee looking at a cancelled order should be
 * told the order is cancelled, not that the driver they picked is off shift -
 * the second answer is true but sends them to fix the wrong thing.
 */
export function resolveAssignment(params: {
  order: AssignableOrder;
  courier: AssignableCourier;
  intent: AssignmentIntent;
}): AssignmentVerdict {
  const { order, courier, intent } = params;

  /* ------------------------------ the order ------------------------------- */

  if (order.fulfillmentType === 'pickup') {
    return refuse(
      ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      'This order is being collected from the branch, so there is nothing to deliver.',
    );
  }

  if (order.status === 'cancelled') {
    return refuse(ERROR_CODES.ORDER_NOT_ASSIGNABLE, 'This order has been cancelled.');
  }

  if (order.status === 'delivered') {
    return refuse(ERROR_CODES.ORDER_NOT_ASSIGNABLE, 'This order has already been delivered.');
  }

  if (intent === 'assign') {
    // An order that already has a driver is the conflicting-assignment case, and
    // it is worth its own code: "already assigned" tells a dispatcher to look at
    // who has it, where "not assignable" would send them looking at the order.
    if (!ASSIGNABLE_FROM.includes(order.status)) {
      return order.currentCourierId === null
        ? refuse(ERROR_CODES.ORDER_NOT_ASSIGNABLE, 'This order is not ready to be dispatched yet.')
        : refuse(
            ERROR_CODES.ORDER_ALREADY_ASSIGNED,
            'Another dispatcher has already assigned this order.',
          );
    }
  } else if (!COURIER_REASSIGNABLE_STATUSES.includes(order.status)) {
    return refuse(
      ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      'The driver has already picked this order up. It cannot be reassigned.',
    );
  }

  // Reassigning an order to the driver who is already carrying it is a click
  // that means nothing. Refused rather than absorbed, because letting it through
  // would release and re-hold the same courier and write an audit event saying a
  // handover happened that did not.
  if (courier.id === order.currentCourierId) {
    return refuse(ERROR_CODES.ORDER_ALREADY_ASSIGNED, 'That driver already has this order.');
  }

  /* ----------------------------- the driver ------------------------------- */

  if (courier.branchId !== order.branchId) {
    return refuse(ERROR_CODES.DRIVER_BRANCH_MISMATCH, 'That driver belongs to another branch.');
  }

  if (!courier.isActive) {
    return refuse(ERROR_CODES.DRIVER_NOT_ACTIVE, 'That driver account is not active.');
  }

  if (courier.hasLogin && !canReceiveAssignment(courier.availability)) {
    return refuse(
      ERROR_CODES.DRIVER_UNAVAILABLE,
      courier.availability === 'busy'
        ? 'That driver is already carrying an order.'
        : 'That driver is not on shift.',
    );
  }

  return { allowed: true };
}

/**
 * Whether a driver may still answer the assignment in front of them.
 *
 * Accepting twice is the common case and it is not misbehaviour: a driver taps
 * "accept", the reply is lost on a bad connection, and they tap again. The
 * second tap is refused with `ASSIGNMENT_ALREADY_ANSWERED` rather than
 * `ILLEGAL_STATUS_TRANSITION` so the app can tell the difference between "you
 * already did this" - show them the order, they are fine - and a genuine
 * disagreement about what state the order is in.
 *
 * The two cases are distinguished by who holds it. An order that moved on while
 * still theirs was answered by them; one that is no longer theirs was taken
 * back by the branch, and saying so is more useful than a generic refusal.
 */
export function resolveAssignmentAnswer(params: {
  status: OrderStatus;
  /** True when the driver answering is the one the delivery leg names. */
  isAssignedDriver: boolean;
}): AssignmentVerdict {
  const { status, isAssignedDriver } = params;

  if (!isAssignedDriver) {
    return refuse(ERROR_CODES.ORDER_ALREADY_ASSIGNED, 'This order is no longer assigned to you.');
  }

  if (status === 'courier_assigned') return { allowed: true };

  if (status === 'cancelled') {
    return refuse(ERROR_CODES.ORDER_NOT_ASSIGNABLE, 'The branch cancelled this order.');
  }

  return refuse(
    ERROR_CODES.ASSIGNMENT_ALREADY_ANSWERED,
    'You have already answered this assignment.',
  );
}
