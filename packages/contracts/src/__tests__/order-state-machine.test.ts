import { describe, expect, it } from 'vitest';

import { ORDER_STATUSES, type OrderStatus } from '../enums.js';
import {
  DRIVER_ORDER_ACTIONS,
  ORDER_ACTIONS,
  TRANSITIONS,
  availableActions,
  customerStepIndex,
  isTerminal,
  resolveTransition,
  type OrderAction,
} from '../order-state-machine.js';

const HAPPY_PATH: Array<[OrderStatus, OrderAction, OrderStatus]> = [
  ['pending', 'accept', 'confirmed'],
  ['confirmed', 'start_preparing', 'preparing'],
  ['preparing', 'mark_ready', 'ready'],
  ['ready', 'request_store_delivery', 'delivery_requested'],
  ['delivery_requested', 'mark_courier_assigned', 'courier_assigned'],
  ['courier_assigned', 'mark_picked_up', 'picked_up'],
  ['picked_up', 'mark_out_for_delivery', 'out_for_delivery'],
  ['out_for_delivery', 'mark_delivered', 'delivered'],
];

describe('happy path', () => {
  it.each(HAPPY_PATH)('employee moves %s -> %s', (from, action, to) => {
    const result = resolveTransition({ current: from, action, actor: 'employee' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.to).toBe(to);
  });

  it('walks the whole workflow end to end', () => {
    let current: OrderStatus = 'pending';
    for (const [, action, expected] of HAPPY_PATH) {
      const result = resolveTransition({ current, action, actor: 'employee' });
      expect(result.ok, `${current} -> ${action}`).toBe(true);
      if (!result.ok) return;
      current = result.to;
      expect(current).toBe(expected);
    }
    expect(current).toBe('delivered');
    expect(isTerminal(current)).toBe(true);
  });
});

describe('illegal transitions', () => {
  it('refuses to skip preparation', () => {
    const result = resolveTransition({
      current: 'pending',
      action: 'mark_ready',
      actor: 'employee',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ILLEGAL_TRANSITION');
  });

  it('refuses to deliver an order that was never dispatched', () => {
    const result = resolveTransition({
      current: 'preparing',
      action: 'mark_delivered',
      actor: 'employee',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ILLEGAL_TRANSITION');
  });

  it.each(['delivered', 'cancelled'] as const)('refuses any change once %s', (terminal) => {
    for (const action of ORDER_ACTIONS) {
      const result = resolveTransition({ current: terminal, action, actor: 'admin' });
      expect(result.ok, `${terminal} + ${action}`).toBe(false);
      if (!result.ok) expect(result.code).toBe('ORDER_TERMINAL');
    }
  });

  it('rejects an unknown action', () => {
    const result = resolveTransition({
      current: 'pending',
      action: 'teleport' as OrderAction,
      actor: 'admin',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNKNOWN_ACTION');
  });
});

describe('actor permissions', () => {
  it('never lets a customer advance the workflow', () => {
    const workflowActions = ORDER_ACTIONS.filter((a) => a !== 'cancel');
    for (const status of ORDER_STATUSES) {
      for (const action of workflowActions) {
        const result = resolveTransition({ current: status, action, actor: 'customer' });
        expect(result.ok, `customer performed ${action} from ${status}`).toBe(false);
      }
    }
  });

  it('lets a customer cancel only before preparation starts', () => {
    expect(resolveTransition({ current: 'pending', action: 'cancel', actor: 'customer' }).ok).toBe(
      true,
    );
    expect(
      resolveTransition({ current: 'confirmed', action: 'cancel', actor: 'customer' }).ok,
    ).toBe(true);

    for (const status of ['preparing', 'ready', 'out_for_delivery'] as const) {
      const result = resolveTransition({ current: status, action: 'cancel', actor: 'customer' });
      expect(result.ok, `customer cancelled from ${status}`).toBe(false);
      if (!result.ok) expect(result.code).toBe('FORBIDDEN_ACTOR');
    }
  });

  it('lets staff cancel from any non-terminal status', () => {
    for (const status of ORDER_STATUSES) {
      if (isTerminal(status)) continue;
      expect(
        resolveTransition({ current: status, action: 'cancel', actor: 'employee' }).ok,
        `employee cancel from ${status}`,
      ).toBe(true);
    }
  });
});

describe('failure and recovery', () => {
  it.each(['courier_assigned', 'picked_up', 'out_for_delivery'] as const)(
    'can fail delivery from %s',
    (status) => {
      const result = resolveTransition({
        current: status,
        action: 'mark_delivery_failed',
        actor: 'employee',
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.to).toBe('delivery_failed');
    },
  );

  it('retries a failed delivery back into the dispatch queue', () => {
    const result = resolveTransition({
      current: 'delivery_failed',
      action: 'retry_delivery',
      actor: 'employee',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.to).toBe('delivery_requested');
  });
});

describe('side-effect flags', () => {
  it('marks cancellation as the only restocking transition', () => {
    const restocking = TRANSITIONS.filter((rule) => rule.restocks);
    expect(restocking).toHaveLength(1);
    expect(restocking[0]?.action).toBe('cancel');
  });

  it('asks for the code on exactly one transition, and only out of arrived', () => {
    const gated = TRANSITIONS.filter((rule) => rule.requiresDeliveryCode);
    expect(gated).toHaveLength(1);
    expect(gated[0]?.to).toBe('delivered');
    // Only out of `arrived`, so there is no path that ends a delivery with a code
    // while the driver is still reporting themselves as on the road.
    expect(gated[0]?.from).toEqual(['arrived']);
  });

  it('gates the driver and not the branch, on the same action name', () => {
    const delivering = TRANSITIONS.filter((rule) => rule.action === 'mark_delivered');
    expect(delivering).toHaveLength(2);

    // The flag lives on the rule rather than on the action precisely because
    // these two share a name. A client that decided "does this need a code"
    // from the action would demand one from the branch closing out an order
    // whose customer is not standing in front of anybody.
    const driver = delivering.find((rule) => rule.actors.includes('driver'));
    const staff = delivering.find((rule) => !rule.actors.includes('driver'));
    expect(driver?.requiresDeliveryCode).toBe(true);
    expect(staff?.requiresDeliveryCode).toBeUndefined();
  });

  it('no longer settles payment as a side effect of delivery', () => {
    // A delivered cash order is not a paid one: the driver is carrying the notes
    // and the branch has not reconciled them. If this flag ever comes back, the
    // two facts have been collapsed into one again.
    expect(TRANSITIONS.some((rule) => 'settlesCod' in rule)).toBe(false);
  });
});

describe('availableActions', () => {
  it('offers exactly one forward step plus cancel mid-workflow', () => {
    expect(availableActions('preparing', 'employee').sort()).toEqual(['cancel', 'mark_ready']);
  });

  it('offers nothing once terminal', () => {
    expect(availableActions('delivered', 'admin')).toEqual([]);
    expect(availableActions('cancelled', 'admin')).toEqual([]);
  });

  it('offers only cancel to a customer on a fresh order', () => {
    expect(availableActions('pending', 'customer')).toEqual(['cancel']);
  });
});

describe('customer tracking view', () => {
  it('collapses internal dispatch steps into one milestone', () => {
    expect(customerStepIndex('ready')).toBe(3);
    expect(customerStepIndex('delivery_requested')).toBe(3);
    expect(customerStepIndex('courier_assigned')).toBe(3);
    expect(customerStepIndex('picked_up')).toBe(3);
  });

  it('advances monotonically along the happy path', () => {
    let previous = -1;
    for (const status of [
      'pending',
      'confirmed',
      'preparing',
      'ready',
      'out_for_delivery',
      'delivered',
    ] as const) {
      const index = customerStepIndex(status);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
  });

  it('reports -1 for failure states', () => {
    expect(customerStepIndex('cancelled')).toBe(-1);
    expect(customerStepIndex('delivery_failed')).toBe(-1);
  });

  it('covers every declared status', () => {
    for (const status of ORDER_STATUSES) {
      expect(typeof customerStepIndex(status)).toBe('number');
    }
  });
});

describe('machine integrity', () => {
  /**
   * This test used to assert the opposite - that no driver actor existed anywhere.
   * The Driver App made that false, so it now pins down the replacement rule, which
   * is the narrow one: a driver may report the four steps they can actually witness
   * and nothing else. Deleting the test rather than inverting it would have left the
   * widening unguarded.
   */
  it('gives the driver the four delivery steps and no others', () => {
    const driverActions = TRANSITIONS.filter((rule) => rule.actors.includes('driver')).map(
      (rule) => rule.action,
    );

    expect(driverActions.sort()).toEqual(
      [...DRIVER_ORDER_ACTIONS].sort(),
      // Anything else here means a driver can move an order the store owns.
    );
  });

  it('keeps accepting, cancelling and re-dispatching with the store', () => {
    for (const action of ['accept', 'mark_courier_assigned', 'retry_delivery', 'cancel'] as const) {
      for (const rule of TRANSITIONS.filter((candidate) => candidate.action === action)) {
        expect(rule.actors, action).not.toContain('driver');
      }
    }
  });

  it('lets only staff and the driver move an order, never a customer beyond cancelling', () => {
    const actors = new Set(TRANSITIONS.flatMap((rule) => rule.actors));
    expect([...actors].sort()).toEqual(['admin', 'branch_manager', 'driver', 'employee']);
  });

  it('makes every status reachable from pending, except pending itself', () => {
    const reachable = new Set<OrderStatus>(['pending']);
    let changed = true;
    while (changed) {
      changed = false;
      for (const rule of TRANSITIONS) {
        if (rule.from.some((s) => reachable.has(s)) && !reachable.has(rule.to)) {
          reachable.add(rule.to);
          changed = true;
        }
      }
    }
    for (const status of ORDER_STATUSES) {
      expect(reachable.has(status), `${status} is unreachable`).toBe(true);
    }
  });

  it('gives every action at least one source status', () => {
    for (const action of ORDER_ACTIONS) {
      const rules = TRANSITIONS.filter((rule) => rule.action === action);
      expect(rules.length, `${action} has no rule`).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(rule.from.length).toBeGreaterThan(0);
      }
    }
  });
});
