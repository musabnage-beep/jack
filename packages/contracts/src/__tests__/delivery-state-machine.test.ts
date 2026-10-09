import { describe, expect, it } from 'vitest';

import {
  COURIER_REASSIGNABLE_STATUSES,
  DRIVER_HELD_STATUSES,
  DRIVER_ORDER_ACTIONS,
  ORDER_ACTIONS,
  TRANSITIONS,
  availableActions,
  customerStepIndex,
  isDriverStepAlreadyDone,
  resolveTransition,
  transitionRequiresCourier,
  transitionRequiresReason,
  type OrderAction,
  type OrderActor,
} from '../order-state-machine.js';
import type { OrderStatus } from '../enums.js';

function resolve(current: OrderStatus, action: OrderAction, actor: OrderActor = 'employee') {
  return resolveTransition({ current, action, actor });
}

/**
 * The happy path the brief spells out, walked one step at a time.
 *
 * Written as the sequence rather than as isolated assertions because the thing
 * worth protecting is that the chain connects: a rule whose `to` nobody else's
 * `from` accepts would pass an individual test and strand every order that
 * reached it.
 */
describe('the delivery lifecycle end to end', () => {
  const walk: ReadonlyArray<[OrderStatus, OrderAction, OrderActor, OrderStatus]> = [
    ['pending', 'accept', 'employee', 'confirmed'],
    ['confirmed', 'start_preparing', 'employee', 'preparing'],
    ['preparing', 'mark_ready', 'employee', 'ready'],
    ['ready', 'request_store_delivery', 'employee', 'delivery_requested'],
    ['delivery_requested', 'mark_courier_assigned', 'employee', 'courier_assigned'],
    ['courier_assigned', 'accept_assignment', 'driver', 'driver_accepted'],
    ['driver_accepted', 'mark_at_store', 'driver', 'driver_at_store'],
    ['driver_at_store', 'mark_picked_up', 'driver', 'picked_up'],
    ['picked_up', 'mark_out_for_delivery', 'driver', 'out_for_delivery'],
    ['out_for_delivery', 'mark_arrived', 'driver', 'arrived'],
    ['arrived', 'mark_delivered', 'driver', 'delivered'],
  ];

  it.each(walk)('%s --%s--> %s', (from, action, actor, to) => {
    expect(resolve(from, action, actor)).toMatchObject({ ok: true, to });
  });

  it('leaves no step unreachable', () => {
    // Every status the walk passes through is produced by the step before it.
    for (let index = 1; index < walk.length; index += 1) {
      expect(walk[index]![0]).toBe(walk[index - 1]![3]);
    }
  });
});

describe('a client naming a status instead of an action', () => {
  it('has no way to, because only actions are accepted', () => {
    // The resolver's input is an action; there is no parameter through which a
    // target status could be supplied, and an unknown one is refused outright.
    expect(resolve('pending', 'delivered' as OrderAction)).toMatchObject({
      ok: false,
      code: 'UNKNOWN_ACTION',
    });
  });

  it('cannot skip the queue by asking for a later step', () => {
    expect(resolve('confirmed', 'mark_delivered')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
    expect(resolve('ready', 'accept_assignment', 'driver')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });

  it('cannot move an order that has already finished', () => {
    for (const action of ORDER_ACTIONS) {
      expect(resolve('delivered', action, 'admin').ok).toBe(false);
      expect(resolve('cancelled', action, 'admin').ok).toBe(false);
    }
  });

  it('reports a terminal order as terminal rather than as an illegal step', () => {
    // An admin looking at the log needs to know the order finished, not that
    // some arrow on a diagram was missing.
    expect(resolve('delivered', 'mark_arrived', 'admin')).toMatchObject({
      code: 'ORDER_TERMINAL',
    });
  });
});

describe('accepting and declining, which only the driver may do', () => {
  it('lets the driver accept an order waiting on them', () => {
    expect(resolve('courier_assigned', 'accept_assignment', 'driver')).toMatchObject({
      ok: true,
      to: 'driver_accepted',
    });
  });

  it.each(['employee', 'branch_manager', 'admin'] as const)(
    'refuses to let %s accept on the driver\u2019s behalf',
    (actor) => {
      // An employee accepting for a driver recreates exactly the ambiguity
      // `driver_accepted` was added to remove.
      expect(resolve('courier_assigned', 'accept_assignment', actor)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN_ACTOR',
      });
    },
  );

  it('refuses a second acceptance', () => {
    expect(resolve('driver_accepted', 'accept_assignment', 'driver')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });

  it('sends a declined order back to the queue, not to another driver', () => {
    // Nothing picks the next driver automatically: a decline usually means
    // something a human needs to read.
    expect(resolve('courier_assigned', 'decline_assignment', 'driver')).toMatchObject({
      ok: true,
      to: 'delivery_requested',
    });
  });

  it('demands a reason for a decline', () => {
    expect(transitionRequiresReason('decline_assignment')).toBe(true);
  });

  it('hands the driver back to the pool when they decline', () => {
    const result = resolve('courier_assigned', 'decline_assignment', 'driver');
    expect(result.ok && result.rule.releasesCourier).toBe(true);
  });

  it('refuses a decline once the driver has already accepted', () => {
    // Past acceptance the way out is a failed delivery or a reassignment, both
    // of which say more than "no thanks".
    expect(resolve('driver_accepted', 'decline_assignment', 'driver')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });
});

describe('assignment and reassignment', () => {
  it('assigns only out of the dispatch queue', () => {
    // Narrow `from` is what makes two racing dispatchers resolvable: the loser
    // re-reads a status that is no longer `delivery_requested`.
    const rules = TRANSITIONS.filter((rule) => rule.action === 'mark_courier_assigned');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.from).toEqual(['delivery_requested']);
  });

  it('refuses a second assignment through the assign action', () => {
    // Letting it through would turn the loser's click into a silent
    // reassignment - the exact outcome the race is meant to prevent.
    expect(resolve('courier_assigned', 'mark_courier_assigned')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });

  it('names the courier on both assignment actions', () => {
    expect(transitionRequiresCourier('mark_courier_assigned')).toBe(true);
    expect(transitionRequiresCourier('reassign_courier')).toBe(true);
    expect(transitionRequiresCourier('mark_picked_up')).toBe(false);
  });

  it.each(COURIER_REASSIGNABLE_STATUSES)('reassigns out of %s', (status) => {
    expect(resolve(status, 'reassign_courier')).toMatchObject({
      ok: true,
      to: 'courier_assigned',
    });
  });

  it.each(['picked_up', 'out_for_delivery', 'arrived'] as const)(
    'refuses to reassign once the bag has left the branch (%s)',
    (status) => {
      expect(resolve(status, 'reassign_courier')).toMatchObject({
        ok: false,
        code: 'ILLEGAL_TRANSITION',
      });
    },
  );

  it('demands a reason and releases the driver losing the order', () => {
    const result = resolve('driver_accepted', 'reassign_courier');
    expect(transitionRequiresReason('reassign_courier')).toBe(true);
    expect(result.ok && result.rule.releasesCourier).toBe(true);
  });

  it('is closed to a driver, who does not decide who carries what', () => {
    expect(resolve('courier_assigned', 'reassign_courier', 'driver')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
    expect(resolve('delivery_requested', 'mark_courier_assigned', 'driver')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
  });
});

describe('reaching the store', () => {
  it('is the driver\u2019s to report and nobody else\u2019s', () => {
    // A counter asserting where a rider is standing would be recording the
    // store's assumption as the driver's word.
    expect(resolve('driver_accepted', 'mark_at_store', 'driver')).toMatchObject({
      ok: true,
      to: 'driver_at_store',
    });
    for (const actor of ['employee', 'branch_manager', 'admin'] as const) {
      expect(resolve('driver_accepted', 'mark_at_store', actor)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN_ACTOR',
      });
    }
  });

  it('cannot be reported before the driver has taken the order', () => {
    expect(resolve('courier_assigned', 'mark_at_store', 'driver')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });

  it('needs no reason - it is a report, not a refusal', () => {
    expect(transitionRequiresReason('mark_at_store')).toBe(false);
    expect(transitionRequiresCourier('mark_at_store')).toBe(false);
  });

  it('leaves the order with the driver it was already with', () => {
    const result = resolve('driver_accepted', 'mark_at_store', 'driver');
    expect(result.ok && result.rule.releasesCourier).toBeFalsy();
  });
});

describe('picking up, which splits by who is carrying it', () => {
  it('lets a driver with the app pick up only once they are at the counter', () => {
    expect(resolve('driver_at_store', 'mark_picked_up', 'driver')).toMatchObject({ ok: true });
    expect(resolve('courier_assigned', 'mark_picked_up', 'driver')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
    expect(resolve('driver_accepted', 'mark_picked_up', 'driver')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
  });

  it('keeps the external-courier path staff have always used', () => {
    // A third-party rider has no app and never accepts anything. Branch staff
    // still go straight from assigned to picked up, exactly as before.
    expect(resolve('courier_assigned', 'mark_picked_up', 'employee')).toMatchObject({
      ok: true,
      to: 'picked_up',
    });
  });

  it('lets staff close the step for a driver whose phone will not send it', () => {
    // The reason `mark_at_store` can be driver-only without stranding anybody:
    // the counter can still record the pickup that actually happened rather
    // than inventing the arrival that was never reported.
    expect(resolve('driver_accepted', 'mark_picked_up', 'employee')).toMatchObject({
      ok: true,
      to: 'picked_up',
    });
    expect(resolve('driver_at_store', 'mark_picked_up', 'employee')).toMatchObject({
      ok: true,
      to: 'picked_up',
    });
  });

  it('keeps every delivery step open to staff, for a driver with a flat phone', () => {
    expect(resolve('picked_up', 'mark_out_for_delivery', 'employee')).toMatchObject({ ok: true });
    expect(resolve('out_for_delivery', 'mark_arrived', 'employee')).toMatchObject({ ok: true });
    expect(resolve('arrived', 'mark_delivered', 'employee')).toMatchObject({ ok: true });
  });
});

describe('arriving', () => {
  it('is now the gate in front of delivered, and used not to be', () => {
    // This reverses what this table said before the delivery code existed, and
    // the reason is the code rather than tidiness. The code is issued when the
    // driver reports arriving; a driver who could close the order straight off
    // the road would be closing it before any code had been minted, which is to
    // say with the one check that exists turned off.
    expect(resolve('arrived', 'mark_delivered', 'driver')).toMatchObject({ ok: true });
    expect(resolve('out_for_delivery', 'mark_delivered', 'driver')).toMatchObject({ ok: false });
  });

  it('names the status in the refusal, because the action itself is theirs', () => {
    // The step stays open to the branch out of `out_for_delivery`, so a driver
    // asking for it there is refused as the wrong actor for that rule. The
    // message has to say which status it means: "a driver may not deliver" is
    // false, and would send them looking for a permission problem instead of
    // the arrival tap they skipped.
    const outcome = resolve('out_for_delivery', 'mark_delivered', 'driver');
    expect(outcome).toMatchObject({ ok: false, code: 'FORBIDDEN_ACTOR' });
    expect(outcome.ok === false && outcome.message).toContain('out_for_delivery');
  });

  it('mints a code the driver must then be told, rather than one they hold', () => {
    const outcome = resolve('arrived', 'mark_delivered', 'driver');
    expect(outcome.ok === true && outcome.rule.requiresDeliveryCode).toBe(true);
  });

  it('earns the customer no new milestone, because the handover is the milestone', () => {
    expect(customerStepIndex('arrived')).toBe(customerStepIndex('out_for_delivery'));
  });

  it('cannot be reported before the driver is on the road', () => {
    expect(resolve('picked_up', 'mark_arrived', 'driver')).toMatchObject({
      ok: false,
      code: 'ILLEGAL_TRANSITION',
    });
  });
});

describe('what the customer is shown', () => {
  it.each([
    'delivery_requested',
    'courier_assigned',
    'driver_accepted',
    'driver_at_store',
    'picked_up',
  ] as const)('collapses %s into one "preparing for dispatch" milestone', (status) => {
    // Which driver agreed to carry an order, and whether one handed it back,
    // is the store's business.
    expect(customerStepIndex(status)).toBe(customerStepIndex('ready'));
  });

  it('never moves the stepper backwards through the happy path', () => {
    const path: readonly OrderStatus[] = [
      'pending',
      'confirmed',
      'preparing',
      'ready',
      'delivery_requested',
      'courier_assigned',
      'driver_accepted',
      'driver_at_store',
      'picked_up',
      'out_for_delivery',
      'arrived',
      'delivered',
    ];

    for (let index = 1; index < path.length; index += 1) {
      expect(customerStepIndex(path[index]!)).toBeGreaterThanOrEqual(
        customerStepIndex(path[index - 1]!),
      );
    }
  });
});

describe('cancellation', () => {
  it.each(DRIVER_HELD_STATUSES)('lets staff cancel an order a driver is holding (%s)', (status) => {
    expect(resolve(status, 'cancel')).toMatchObject({ ok: true, to: 'cancelled' });
  });

  it('puts the stock back and frees the driver', () => {
    const result = resolve('driver_accepted', 'cancel');
    expect(result.ok && result.rule.restocks).toBe(true);
    expect(result.ok && result.rule.releasesCourier).toBe(true);
  });

  it('demands a reason, because the customer has to be told why', () => {
    expect(transitionRequiresReason('cancel')).toBe(true);
  });

  it.each(DRIVER_HELD_STATUSES)('refuses a customer cancelling at %s', (status) => {
    // Past preparation the store has committed materials, so it becomes a
    // staff decision.
    expect(resolve(status, 'cancel', 'customer')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
  });

  it('is closed to the driver, who reports facts rather than making the call', () => {
    expect(resolve('driver_accepted', 'cancel', 'driver')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ACTOR',
    });
  });
});

describe('a failed delivery', () => {
  it.each(DRIVER_HELD_STATUSES)('can be reported from %s', (status) => {
    expect(resolve(status, 'mark_delivery_failed', 'driver')).toMatchObject({
      ok: true,
      to: 'delivery_failed',
    });
  });

  it('demands a reason and frees the driver', () => {
    const result = resolve('arrived', 'mark_delivery_failed', 'driver');
    expect(transitionRequiresReason('mark_delivery_failed')).toBe(true);
    expect(result.ok && result.rule.releasesCourier).toBe(true);
  });

  it('goes back to the queue on a retry, needing a fresh assignment', () => {
    expect(resolve('delivery_failed', 'retry_delivery')).toMatchObject({
      ok: true,
      to: 'delivery_requested',
    });
  });

  it('is not a terminal state, so a second attempt is possible', () => {
    expect(availableActions('delivery_failed', 'employee').length).toBeGreaterThan(0);
  });
});

describe('the dashboard\u2019s buttons', () => {
  it('offers a dispatcher exactly the dispatch decision at delivery_requested', () => {
    expect(availableActions('delivery_requested', 'employee')).toEqual([
      'mark_courier_assigned',
      'cancel',
    ]);
  });

  it('offers a driver nothing on an order nobody has given them yet', () => {
    // `actors` answers "may this kind of actor ever do this"; which order is
    // theirs is matched at the endpoint, before the resolver is reached.
    expect(availableActions('delivery_requested', 'driver')).toEqual([]);
  });

  it('offers the assigned driver only accept or decline', () => {
    expect(availableActions('courier_assigned', 'driver')).toEqual([
      'accept_assignment',
      'decline_assignment',
      'mark_delivery_failed',
    ]);
  });

  /**
   * One forward step per state, all the way down the leg.
   *
   * This is the brief's "only show valid action for current state" expressed
   * where it can actually be enforced. The driver app reads the same table, so
   * a button it has no business drawing is a rule the server would refuse
   * anyway - and this is the assertion that keeps those two facts the same one.
   */
  it.each([
    ['driver_accepted', 'mark_at_store'],
    ['driver_at_store', 'mark_picked_up'],
    ['picked_up', 'mark_out_for_delivery'],
    ['arrived', 'mark_delivered'],
  ] as const)('offers a driver at %s exactly one way forward: %s', (status, expected) => {
    const forward = availableActions(status, 'driver').filter(
      (action) => action !== 'mark_delivery_failed',
    );
    expect(forward).toEqual([expected]);
  });

  it('leaves a driver on the road one way forward too, and it is arriving', () => {
    // There is no longer a state from which a driver has a choice. The app does
    // not have to narrow anything, which is the point: a shortcut the table does
    // not offer is a shortcut no build of the app can take, including an old one.
    expect(
      availableActions('out_for_delivery', 'driver').filter(
        (action) => action !== 'mark_delivery_failed',
      ),
    ).toEqual(['mark_arrived']);
  });

  it('still lets the branch close out a delivery straight off the road', () => {
    // The fallback that the driver lost. A phone in a canal, a rider who has
    // gone home, a customer on the phone to the shop confirming they got it -
    // somebody has to be able to finish the order, and that somebody is staff,
    // on the record, with `verifiedAt` left null to say nobody was witnessed.
    expect(availableActions('out_for_delivery', 'employee')).toContain('mark_delivered');
  });
});

/**
 * The second tap.
 *
 * A driver on a bad connection taps "picked up", sees nothing happen, and taps
 * again. The first request landed. Answering the second with a red error would
 * teach them to distrust a screen they are relying on, so the caller asks this
 * and returns the order as it stands instead.
 */
describe('a step that has already happened', () => {
  it.each([
    ['driver_accepted', 'accept_assignment'],
    ['driver_at_store', 'mark_at_store'],
    ['picked_up', 'mark_picked_up'],
    ['out_for_delivery', 'mark_out_for_delivery'],
    ['arrived', 'mark_arrived'],
    ['delivered', 'mark_delivered'],
  ] as const)('reads a repeat of %2$s at %1$s as already done', (current, action) => {
    expect(isDriverStepAlreadyDone({ current, action })).toBe(true);
  });

  it('reads a step further on as already done, never as one to redo', () => {
    // A driver who is out for delivery tapping "picked up" again is looking at
    // a stale screen, not asking to put the bag back on the shelf.
    expect(isDriverStepAlreadyDone({ current: 'arrived', action: 'mark_picked_up' })).toBe(true);
    expect(isDriverStepAlreadyDone({ current: 'delivered', action: 'mark_at_store' })).toBe(true);
  });

  it.each([
    ['driver_accepted', 'mark_at_store'],
    ['driver_at_store', 'mark_picked_up'],
    ['picked_up', 'mark_out_for_delivery'],
    ['out_for_delivery', 'mark_delivered'],
  ] as const)('leaves the genuine next step at %s alone', (current, action) => {
    expect(isDriverStepAlreadyDone({ current, action })).toBe(false);
  });

  it('never swallows a refusal, because each one carries its own reason', () => {
    // Two declines are two explanations the branch is owed, and quietly
    // dropping the second would hide one of them.
    for (const current of DRIVER_HELD_STATUSES) {
      expect(isDriverStepAlreadyDone({ current, action: 'mark_delivery_failed' })).toBe(false);
      expect(isDriverStepAlreadyDone({ current, action: 'decline_assignment' })).toBe(false);
    }
  });

  it('says nothing about an order that has left the driver leg', () => {
    // A cancelled order is not a completed step; the resolver refuses it on its
    // own terms, and a replay must not turn that refusal into a quiet success.
    expect(isDriverStepAlreadyDone({ current: 'cancelled', action: 'mark_picked_up' })).toBe(false);
    expect(isDriverStepAlreadyDone({ current: 'delivery_failed', action: 'mark_arrived' })).toBe(
      false,
    );
    expect(
      isDriverStepAlreadyDone({ current: 'delivery_requested', action: 'mark_at_store' }),
    ).toBe(false);
  });

  it('is not a licence to skip a step', () => {
    // `driver_accepted` has not reached the counter, so "picked up" is still a
    // real request - and the resolver is what refuses it.
    expect(isDriverStepAlreadyDone({ current: 'driver_accepted', action: 'mark_picked_up' })).toBe(
      false,
    );
    expect(resolve('driver_accepted', 'mark_picked_up', 'driver')).toMatchObject({ ok: false });
  });

  it('never offers a customer anything but cancelling, and only early', () => {
    expect(availableActions('pending', 'customer')).toEqual(['cancel']);
    expect(availableActions('preparing', 'customer')).toEqual([]);
  });
});

describe('the table itself', () => {
  it('lists every driver action as driver-permitted somewhere', () => {
    for (const action of DRIVER_ORDER_ACTIONS) {
      const allowed = TRANSITIONS.some(
        (rule) => rule.action === action && rule.actors.includes('driver'),
      );
      expect(allowed, `${action} is unreachable by a driver`).toBe(true);
    }
  });

  it('gives every action at least one rule', () => {
    for (const action of ORDER_ACTIONS) {
      expect(
        TRANSITIONS.some((rule) => rule.action === action),
        `${action} has no rule`,
      ).toBe(true);
    }
  });

  it('never lets the customer or system move an order through this table', () => {
    // Customer cancellation is handled by its own branch in the resolver; no
    // rule grants either actor a seat at the table.
    for (const rule of TRANSITIONS) {
      expect(rule.actors).not.toContain('customer');
      expect(rule.actors).not.toContain('system');
    }
  });

  it('requires a courier only where one is being named', () => {
    for (const rule of TRANSITIONS) {
      if (rule.requiresCourier === true) {
        expect(['mark_courier_assigned', 'reassign_courier']).toContain(rule.action);
      }
    }
  });
});
