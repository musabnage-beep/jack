import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '../errors.js';
import {
  resolveAssignment,
  resolveAssignmentAnswer,
  type AssignableCourier,
  type AssignableOrder,
  type AssignmentIntent,
} from '../assignment-rules.js';
import type { OrderStatus } from '../enums.js';

const BRANCH = '11111111-1111-1111-1111-111111111111';
const OTHER_BRANCH = '22222222-2222-2222-2222-222222222222';
const DRIVER = '33333333-3333-3333-3333-333333333333';
const OTHER_DRIVER = '44444444-4444-4444-4444-444444444444';

/** An order sitting in the dispatch queue, waiting for its first driver. */
function order(overrides: Partial<AssignableOrder> = {}): AssignableOrder {
  return {
    status: 'delivery_requested',
    branchId: BRANCH,
    fulfillmentType: 'delivery',
    currentCourierId: null,
    ...overrides,
  };
}

/** A driver of this branch, on shift, with the app in their hand. */
function courier(overrides: Partial<AssignableCourier> = {}): AssignableCourier {
  return {
    id: DRIVER,
    branchId: BRANCH,
    isActive: true,
    hasLogin: true,
    availability: 'online',
    ...overrides,
  };
}

function verdict(
  params: {
    order?: Partial<AssignableOrder>;
    courier?: Partial<AssignableCourier>;
    intent?: AssignmentIntent;
  } = {},
) {
  return resolveAssignment({
    order: order(params.order),
    courier: courier(params.courier),
    intent: params.intent ?? 'assign',
  });
}

describe('assigning a driver', () => {
  it('allows an online driver of the branch to take a requested delivery', () => {
    expect(verdict()).toEqual({ allowed: true });
  });

  it('allows an external courier who has no app and therefore no shift', () => {
    // Branches dispatched to third-party riders before the Driver App existed.
    // Demanding they "go online" would break those branches.
    expect(verdict({ courier: { hasLogin: false, availability: 'offline' } })).toEqual({
      allowed: true,
    });
  });
});

describe('the driver the dispatcher picked', () => {
  it('refuses a driver who is already carrying an order', () => {
    expect(verdict({ courier: { availability: 'busy' } })).toEqual({
      allowed: false,
      code: ERROR_CODES.DRIVER_UNAVAILABLE,
      message: 'That driver is already carrying an order.',
    });
  });

  it('refuses a driver who is off shift', () => {
    expect(verdict({ courier: { availability: 'offline' } })).toEqual({
      allowed: false,
      code: ERROR_CODES.DRIVER_UNAVAILABLE,
      message: 'That driver is not on shift.',
    });
  });

  it('separates "off shift" from "not on the payroll"', () => {
    // A dispatcher can wait out a shift. A deactivated account needs an admin,
    // so the two cannot share a code.
    expect(verdict({ courier: { isActive: false } })).toMatchObject({
      code: ERROR_CODES.DRIVER_NOT_ACTIVE,
    });
    expect(verdict({ courier: { availability: 'offline' } })).toMatchObject({
      code: ERROR_CODES.DRIVER_UNAVAILABLE,
    });
  });

  it('refuses a driver who belongs to another branch', () => {
    expect(verdict({ courier: { branchId: OTHER_BRANCH } })).toEqual({
      allowed: false,
      code: ERROR_CODES.DRIVER_BRANCH_MISMATCH,
      message: 'That driver belongs to another branch.',
    });
  });

  it('checks the branch before the shift', () => {
    // A driver who is both on another branch and off shift is a record to fix,
    // not a shift to wait out, and the first answer is the useful one.
    expect(verdict({ courier: { branchId: OTHER_BRANCH, availability: 'offline' } })).toMatchObject(
      { code: ERROR_CODES.DRIVER_BRANCH_MISMATCH },
    );
  });

  it('ignores the availability of a courier with no app even when inactive matters', () => {
    // No login means no shift to consult, but "not active" still applies: an
    // external rider the branch has stopped using is not dispatchable.
    expect(verdict({ courier: { hasLogin: false, isActive: false } })).toMatchObject({
      code: ERROR_CODES.DRIVER_NOT_ACTIVE,
    });
  });
});

describe('the order the dispatcher is looking at', () => {
  it('refuses a cancelled order', () => {
    expect(verdict({ order: { status: 'cancelled' } })).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      message: 'This order has been cancelled.',
    });
  });

  it('refuses a delivered order', () => {
    expect(verdict({ order: { status: 'delivered' } })).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      message: 'This order has already been delivered.',
    });
  });

  it('refuses a pickup order, which has nothing to deliver', () => {
    expect(verdict({ order: { fulfillmentType: 'pickup' } })).toMatchObject({
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
    });
  });

  it('answers about the order before the driver', () => {
    // Telling a dispatcher their driver is off shift, when the real problem is
    // that the order was cancelled, sends them to fix the wrong thing.
    expect(
      verdict({
        order: { status: 'cancelled' },
        courier: { isActive: false, branchId: OTHER_BRANCH, availability: 'offline' },
      }),
    ).toMatchObject({ code: ERROR_CODES.ORDER_NOT_ASSIGNABLE });
  });

  const tooEarly: readonly OrderStatus[] = ['pending', 'confirmed', 'preparing', 'ready'];

  it.each(tooEarly)('refuses to dispatch an order still at %s', (status) => {
    expect(verdict({ order: { status } })).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      message: 'This order is not ready to be dispatched yet.',
    });
  });
});

describe('two dispatchers at once', () => {
  /**
   * The race itself is settled by a row lock in the API, not here. What this
   * covers is the answer the loser gets: by the time the second transaction
   * takes the lock, the order has moved to `courier_assigned` and carries a
   * courier, and that pair is what turns a generic refusal into a specific one.
   */
  it('tells the second dispatcher the order is already assigned', () => {
    expect(
      verdict({
        order: { status: 'courier_assigned', currentCourierId: OTHER_DRIVER },
        courier: { id: DRIVER },
      }),
    ).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_ALREADY_ASSIGNED,
      message: 'Another dispatcher has already assigned this order.',
    });
  });

  it('distinguishes "already taken" from "not ready yet"', () => {
    // Both are refusals out of a non-dispatchable status, but one sends the
    // dispatcher to look at who has it and the other at the kitchen.
    expect(verdict({ order: { status: 'preparing' } })).toMatchObject({
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
    });
    expect(
      verdict({ order: { status: 'courier_assigned', currentCourierId: OTHER_DRIVER } }),
    ).toMatchObject({ code: ERROR_CODES.ORDER_ALREADY_ASSIGNED });
  });
});

describe('reassigning to a different driver', () => {
  const assigned = { status: 'courier_assigned' as OrderStatus, currentCourierId: OTHER_DRIVER };

  it('moves an assigned order to another driver', () => {
    expect(verdict({ order: assigned, intent: 'reassign' })).toEqual({ allowed: true });
  });

  it('moves an order the driver accepted but has not collected', () => {
    expect(
      verdict({
        order: { status: 'driver_accepted', currentCourierId: OTHER_DRIVER },
        intent: 'reassign',
      }),
    ).toEqual({ allowed: true });
  });

  const collected: readonly OrderStatus[] = ['picked_up', 'out_for_delivery', 'arrived'];

  it.each(collected)('refuses once the driver physically has the bag (%s)', (status) => {
    // The goods are in someone's car. Moving the record does not move them, and
    // a dashboard claiming a different driver has it would be lying.
    expect(
      verdict({ order: { status, currentCourierId: OTHER_DRIVER }, intent: 'reassign' }),
    ).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      message: 'The driver has already picked this order up. It cannot be reassigned.',
    });
  });

  it('refuses to reassign an order to the driver already holding it', () => {
    // Letting it through would release and re-hold the same courier and write
    // an audit event saying a handover happened that did not.
    expect(
      verdict({
        order: { status: 'courier_assigned', currentCourierId: DRIVER },
        courier: { id: DRIVER },
        intent: 'reassign',
      }),
    ).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_ALREADY_ASSIGNED,
      message: 'That driver already has this order.',
    });
  });

  it('still applies every driver check to the replacement', () => {
    expect(
      verdict({ order: assigned, courier: { availability: 'busy' }, intent: 'reassign' }),
    ).toMatchObject({ code: ERROR_CODES.DRIVER_UNAVAILABLE });
    expect(
      verdict({ order: assigned, courier: { branchId: OTHER_BRANCH }, intent: 'reassign' }),
    ).toMatchObject({ code: ERROR_CODES.DRIVER_BRANCH_MISMATCH });
    expect(
      verdict({ order: assigned, courier: { isActive: false }, intent: 'reassign' }),
    ).toMatchObject({ code: ERROR_CODES.DRIVER_NOT_ACTIVE });
  });

  it('refuses to reassign a cancelled order', () => {
    expect(
      verdict({
        order: { status: 'cancelled', currentCourierId: OTHER_DRIVER },
        intent: 'reassign',
      }),
    ).toMatchObject({ code: ERROR_CODES.ORDER_NOT_ASSIGNABLE });
  });
});

describe('a driver answering an assignment', () => {
  it('lets the assigned driver answer an order waiting on them', () => {
    expect(resolveAssignmentAnswer({ status: 'courier_assigned', isAssignedDriver: true })).toEqual(
      { allowed: true },
    );
  });

  it('refuses a driver the order is not assigned to', () => {
    expect(
      resolveAssignmentAnswer({ status: 'courier_assigned', isAssignedDriver: false }),
    ).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_ALREADY_ASSIGNED,
      message: 'This order is no longer assigned to you.',
    });
  });

  it('refuses a second acceptance with a code the app can act on', () => {
    // A lost response and a second tap is the common case, not misbehaviour.
    // The app shows them the order rather than an error about status.
    expect(resolveAssignmentAnswer({ status: 'driver_accepted', isAssignedDriver: true })).toEqual({
      allowed: false,
      code: ERROR_CODES.ASSIGNMENT_ALREADY_ANSWERED,
      message: 'You have already answered this assignment.',
    });
  });

  it('refuses an answer once the driver has already moved the order on', () => {
    expect(
      resolveAssignmentAnswer({ status: 'out_for_delivery', isAssignedDriver: true }),
    ).toMatchObject({ code: ERROR_CODES.ASSIGNMENT_ALREADY_ANSWERED });
  });

  it('tells a driver holding a cancelled order what actually happened', () => {
    // "You already answered this" would be both wrong and useless to someone
    // about to drive somewhere.
    expect(resolveAssignmentAnswer({ status: 'cancelled', isAssignedDriver: true })).toEqual({
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_ASSIGNABLE,
      message: 'The branch cancelled this order.',
    });
  });

  it('answers "not yours" before anything about the status', () => {
    // A reassigned order is cancelled for nobody; the driver who lost it needs
    // to know it moved, not to be told about its state.
    expect(resolveAssignmentAnswer({ status: 'cancelled', isAssignedDriver: false })).toMatchObject(
      { code: ERROR_CODES.ORDER_ALREADY_ASSIGNED },
    );
  });
});
