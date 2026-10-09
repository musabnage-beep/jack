/**
 * Order state machine.
 *
 * The backend is the only authority for order status. A client never sends a status;
 * it sends an *action*, and the server resolves the transition here. Any illegal
 * transition is a 409, never a silent no-op.
 *
 * Two actors advance the delivery leg, and the split between them is not arbitrary.
 * Everything up to and including the hand-over - accepting the order, preparing it,
 * deciding who carries it - is the store's call and stays with branch staff. The five
 * steps that only the person on the ground can honestly report - at the store, picked
 * up, out for delivery, delivered, failed - are open to that order's own `driver`
 * as well.
 *
 * Branch staff keep four of those five: a driver's phone goes flat, and the store
 * still has to be able to close the order out. `mark_at_store` is the exception and
 * is driver-only, for the same reason `accept_assignment` is - it is a claim about
 * where a particular person is standing, and a counter that could make it on their
 * behalf would be recording its own guess as the driver's word.
 *
 * The last of those five carries one condition the others do not. `delivered` is
 * where the order stops, so a driver reaches it out of `arrived` and only with the
 * code the customer is holding - see `delivery-verification.ts` for why the only
 * witness to a handover is the person receiving it. Branch staff keep a plain rule
 * with no code, because the deliveries that need closing out by the counter are
 * exactly the ones no phone was able to report.
 *
 * Being listed here is necessary but not sufficient. `actors` answers "may this kind
 * of actor ever do this?"; it says nothing about *which* order, and the driver
 * endpoints match the order to the signed-in driver before they ever get here.
 */

import { type OrderStatus } from './enums.js';

export const ORDER_ACTIONS = [
  'accept',
  'start_preparing',
  'mark_ready',
  'request_store_delivery',
  'mark_courier_assigned',
  'reassign_courier',
  'accept_assignment',
  'decline_assignment',
  'mark_at_store',
  'mark_picked_up',
  'mark_out_for_delivery',
  'mark_arrived',
  'mark_delivered',
  'mark_delivery_failed',
  'retry_delivery',
  'cancel',
] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/** Who is permitted to invoke an action. Enforced again by the RBAC guard. */
export type OrderActor = 'customer' | 'employee' | 'branch_manager' | 'admin' | 'driver' | 'system';

/** Branch staff. Both carry the same authority over an order in their own branch. */
const STORE_STAFF = ['employee', 'branch_manager', 'admin'] as const;

/** The delivery steps a driver may report for an order that is theirs. */
export const DRIVER_ORDER_ACTIONS = [
  'accept_assignment',
  'decline_assignment',
  'mark_at_store',
  'mark_picked_up',
  'mark_out_for_delivery',
  'mark_arrived',
  'mark_delivered',
  'mark_delivery_failed',
] as const;
export type DriverOrderAction = (typeof DRIVER_ORDER_ACTIONS)[number];

export type TransitionRule = {
  action: OrderAction;
  from: readonly OrderStatus[];
  to: OrderStatus;
  actors: readonly OrderActor[];
  /** True when the transition must release reserved stock in the same transaction. */
  restocks?: boolean;
  /**
   * True when the transition is granted by the customer's own delivery code and
   * refused without it.
   *
   * On the rule rather than the action, because one action carries both the
   * driver's rule and the branch's fallback and only the first has a customer
   * standing in front of it. A client must not read this off the action name.
   */
  requiresDeliveryCode?: boolean;
  /**
   * True when the courier currently on the delivery stops being responsible for
   * it. Declining and reassigning release just as delivering does; the driver is
   * handed back to the dispatch pool either way.
   */
  releasesCourier?: boolean;
  /**
   * True when the transition is meaningless without a written reason. Every one
   * of these takes something away from somebody - the customer's order, a
   * driver's delivery, a branch's expectation that the goods are moving - and
   * the person on the other end is owed an explanation.
   */
  requiresReason?: boolean;
  /** True when the transition names the courier taking the order. */
  requiresCourier?: boolean;
};

const STORE_STAFF_AND_DRIVER = [...STORE_STAFF, 'driver'] as const;

/** Only the driver holding the assignment answers it. See `TRANSITIONS`. */
const DRIVER_ONLY = ['driver'] as const;

export const TRANSITIONS: readonly TransitionRule[] = [
  { action: 'accept', from: ['pending'], to: 'confirmed', actors: STORE_STAFF },
  {
    action: 'start_preparing',
    from: ['confirmed'],
    to: 'preparing',
    actors: STORE_STAFF,
  },
  { action: 'mark_ready', from: ['preparing'], to: 'ready', actors: STORE_STAFF },
  {
    action: 'request_store_delivery',
    from: ['ready'],
    to: 'delivery_requested',
    actors: STORE_STAFF,
  },
  /**
   * The first assignment, and only ever the first.
   *
   * `from` is the single status `delivery_requested`, which is what makes two
   * dispatchers racing each other resolvable. Both lock the order row; the
   * winner moves it to `courier_assigned`; the loser re-reads that status, finds
   * it is not `delivery_requested`, and is refused. Widening this to accept an
   * already-assigned order would turn the loser's click into a silent
   * reassignment - the exact outcome the race is supposed to prevent.
   */
  {
    action: 'mark_courier_assigned',
    from: ['delivery_requested'],
    to: 'courier_assigned',
    actors: STORE_STAFF,
    requiresCourier: true,
  },
  /**
   * Taking an order off one driver and giving it to another.
   *
   * A separate action rather than a second `from` on the one above, so that a
   * dispatcher has to mean it. It is available only while the goods are still on
   * the branch's shelf: once a driver has physically picked the order up,
   * reassigning it in software would leave the bag with someone the system no
   * longer believes is carrying it.
   */
  {
    action: 'reassign_courier',
    from: ['courier_assigned', 'driver_accepted', 'driver_at_store'],
    to: 'courier_assigned',
    actors: STORE_STAFF,
    requiresCourier: true,
    requiresReason: true,
    releasesCourier: true,
  },
  /**
   * The driver agreeing to carry it. Driver-only, and that is the point: an
   * employee who could accept on a driver's behalf would recreate exactly the
   * ambiguity `driver_accepted` was added to remove.
   */
  {
    action: 'accept_assignment',
    from: ['courier_assigned'],
    to: 'driver_accepted',
    actors: DRIVER_ONLY,
  },
  /**
   * The driver refusing it, with a reason, before they have touched it.
   *
   * The order goes back to `delivery_requested` - the dispatch queue - and not
   * to another driver. Nothing in this system picks the next one automatically,
   * because a decline usually means something a human needs to read: the bike is
   * out of fuel, the address is across town, the shift ends in five minutes.
   */
  {
    action: 'decline_assignment',
    from: ['courier_assigned'],
    to: 'delivery_requested',
    actors: DRIVER_ONLY,
    requiresReason: true,
    releasesCourier: true,
  },
  /**
   * The driver reaching the branch, empty-handed.
   *
   * Driver-only and deliberately so. Every other step on the leg is a fact two
   * people can see, and staff keep a copy of it for the day a phone dies. This
   * one is a claim about where one person is standing, and a counter that could
   * assert it on their behalf would be recording the store's assumption as the
   * driver's word - which is precisely what makes the store's own handover time,
   * measured from here to `picked_up`, worth anything.
   *
   * A driver whose phone will not send it is not stranded: `mark_picked_up`
   * still runs from `driver_accepted` for staff, so the counter closes the step
   * that actually happened rather than inventing the one that did not.
   */
  {
    action: 'mark_at_store',
    from: ['driver_accepted'],
    to: 'driver_at_store',
    actors: DRIVER_ONLY,
  },
  /**
   * Picking the order up. Three rules for one action, split by who is carrying
   * it and by how much of the leg they reported on the way.
   *
   * A driver with the app has announced themselves at the counter, so their
   * pickup is legal only from `driver_at_store` - the step immediately before
   * it, and the one their own app offers them.
   *
   * Branch staff keep both of the shortcuts, and each is a real situation rather
   * than a hedge. `driver_accepted` is the rider standing at the counter whose
   * phone will not talk to the network; `courier_assigned` is an external
   * courier who has no app and never accepts anything, which is how every branch
   * dispatching a third-party rider worked before this module existed,
   * unchanged.
   */
  {
    action: 'mark_picked_up',
    from: ['driver_at_store'],
    to: 'picked_up',
    actors: STORE_STAFF_AND_DRIVER,
  },
  {
    action: 'mark_picked_up',
    from: ['driver_accepted', 'courier_assigned'],
    to: 'picked_up',
    actors: STORE_STAFF,
  },
  {
    action: 'mark_out_for_delivery',
    from: ['picked_up'],
    to: 'out_for_delivery',
    actors: STORE_STAFF_AND_DRIVER,
  },
  {
    action: 'mark_arrived',
    from: ['out_for_delivery'],
    to: 'arrived',
    actors: STORE_STAFF_AND_DRIVER,
  },
  /**
   * The handover, as the driver reports it: out of `arrived` only, and only with
   * the customer's own code.
   *
   * `arrived` used to be a refinement of `out_for_delivery` rather than a gate in
   * front of it, on the reasoning that a driver who hands the bag over without
   * first tapping "arrived" has still delivered the order. That is true about the
   * world and was the wrong rule for the database. Reporting arrival is what
   * issues the code, so a driver who skips it is a driver with nothing to be
   * checked against, and a step that can be skipped is a check that can be
   * skipped. The tap costs a second and it is the second that buys the witness.
   *
   * There is no `settlesCod` here and there is no equivalent. Handing over a bag
   * and settling a bill are two events, they can fail independently, and a system
   * that performs the second one because the first happened has no way to
   * represent the driver who delivered the order and then lost the cash. What the
   * delivery records is the amount of cash the driver took; whether the branch
   * has since received it is the branch's own reconciliation and not this
   * transition's business.
   */
  {
    action: 'mark_delivered',
    from: ['arrived'],
    to: 'delivered',
    actors: DRIVER_ONLY,
    requiresDeliveryCode: true,
    releasesCourier: true,
  },
  /**
   * The same handover, closed out by the branch.
   *
   * Keeps the wider `from` and asks for no code, because this is the rule for
   * every delivery the driver's phone could not report: the external rider with
   * no app, the handset that died on the stairs, the order a manager is clearing
   * at the end of the night. Narrowing it would not make a delivery more
   * verifiable, it would make an unverifiable delivery unrecordable - and a
   * branch that cannot close an order out will close it out by inventing one it
   * can.
   *
   * That this is a weaker check than the driver's is visible rather than hidden:
   * the status event names the member of staff who used it, so "delivered by the
   * counter without a code" is a sentence the audit trail can say out loud.
   */
  {
    action: 'mark_delivered',
    from: ['out_for_delivery', 'arrived'],
    to: 'delivered',
    actors: STORE_STAFF,
    releasesCourier: true,
  },
  {
    action: 'mark_delivery_failed',
    from: [
      'courier_assigned',
      'driver_accepted',
      'driver_at_store',
      'picked_up',
      'out_for_delivery',
      'arrived',
    ],
    to: 'delivery_failed',
    actors: STORE_STAFF_AND_DRIVER,
    requiresReason: true,
    releasesCourier: true,
  },
  {
    action: 'retry_delivery',
    from: ['delivery_failed'],
    to: 'delivery_requested',
    actors: STORE_STAFF,
  },
  {
    action: 'cancel',
    from: [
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
      'delivery_failed',
    ],
    to: 'cancelled',
    actors: STORE_STAFF,
    restocks: true,
    requiresReason: true,
    releasesCourier: true,
  },
];

/** The statuses in which an order is a named driver's responsibility. */
export const DRIVER_HELD_STATUSES: readonly OrderStatus[] = [
  'courier_assigned',
  'driver_accepted',
  'driver_at_store',
  'picked_up',
  'out_for_delivery',
  'arrived',
];

/**
 * The statuses before the goods have physically left the branch.
 *
 * Reassignment stops here. Everything in this list is a dispatch decision on
 * paper; everything after it would need someone to drive the bag back. A driver
 * standing at the counter still qualifies - they are holding nothing yet, and a
 * branch that has just watched one turn up with a flat tyre should be able to
 * hand the order to the rider behind them.
 */
export const COURIER_REASSIGNABLE_STATUSES: readonly OrderStatus[] = [
  'courier_assigned',
  'driver_accepted',
  'driver_at_store',
];

/**
 * The driver's leg as a ladder, in the order a delivery climbs it.
 *
 * Only the forward steps are here. Declining and failing are refusals that leave
 * the ladder rather than rungs on it, and the two shortcuts staff may take -
 * straight to `picked_up` from an earlier rung - skip rungs without reordering
 * them, so a status's position is still well defined.
 */
const DRIVER_LEG_ORDER: readonly OrderStatus[] = [
  'courier_assigned',
  'driver_accepted',
  'driver_at_store',
  'picked_up',
  'out_for_delivery',
  'arrived',
  'delivered',
];

/**
 * Whether a driver's step has already happened.
 *
 * This is the second tap, and it is not misbehaviour. A driver reports arriving
 * at the store, the reply is lost in the dead spot every concrete loading bay
 * has, and they tap again. The transition table will refuse the second tap
 * because the order has already moved, and refusing is the right answer for the
 * *database* and the wrong answer for the person holding the phone: nothing went
 * wrong, and showing them a conflict invites them to go and find a member of
 * staff about an order that is proceeding perfectly.
 *
 * So the caller asks this first, and on a yes returns the order as it stands
 * instead of an error. It is a read of committed state, never a licence to skip
 * one: a driver who never tapped "at store" gets `false` here and is refused by
 * the table, which is exactly what should happen. The check is deliberately
 * `>=` rather than `===`, because an order that has run further ahead than this
 * step is even more certainly past it.
 *
 * Only the forward steps qualify. Declining and reporting a failure carry a
 * written reason and take something away from somebody, and quietly swallowing
 * a repeat of either would hide a second explanation the branch is owed.
 */
export function isDriverStepAlreadyDone(params: {
  current: OrderStatus;
  action: OrderAction;
}): boolean {
  if (params.action === 'decline_assignment' || params.action === 'mark_delivery_failed') {
    return false;
  }

  const rule = TRANSITIONS.find(
    (candidate) => candidate.action === params.action && candidate.actors.includes('driver'),
  );
  if (rule === undefined) return false;

  const reached = DRIVER_LEG_ORDER.indexOf(params.current);
  const target = DRIVER_LEG_ORDER.indexOf(rule.to);
  // An order that has left the ladder - cancelled, failed - is not "past" any
  // step. It is somewhere else, and the driver is owed the real refusal.
  if (reached < 0 || target < 0) return false;

  return reached >= target;
}

/**
 * A customer may cancel only while the order has not entered preparation.
 * Past that point the store has already committed materials, so cancellation
 * becomes a staff decision.
 */
export const CUSTOMER_CANCELLABLE_STATUSES: readonly OrderStatus[] = ['pending', 'confirmed'];

export const TERMINAL_STATUSES: readonly OrderStatus[] = ['delivered', 'cancelled'];

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export type TransitionResult =
  | { ok: true; rule: TransitionRule; to: OrderStatus }
  | { ok: false; code: TransitionErrorCode; message: string };

export type TransitionErrorCode =
  'UNKNOWN_ACTION' | 'ILLEGAL_TRANSITION' | 'FORBIDDEN_ACTOR' | 'ORDER_TERMINAL';

/**
 * Pure resolver. Returns the target status or a typed refusal; it never throws,
 * so callers must handle the failure branch explicitly.
 */
export function resolveTransition(params: {
  current: OrderStatus;
  action: OrderAction;
  actor: OrderActor;
}): TransitionResult {
  const { current, action, actor } = params;

  const candidates = TRANSITIONS.filter((rule) => rule.action === action);
  if (candidates.length === 0) {
    return { ok: false, code: 'UNKNOWN_ACTION', message: `Unknown order action "${action}"` };
  }

  if (isTerminal(current)) {
    return {
      ok: false,
      code: 'ORDER_TERMINAL',
      message: `Order is already ${current} and cannot change status`,
    };
  }

  const reachable = candidates.filter((candidate) => candidate.from.includes(current));
  if (reachable.length === 0) {
    return {
      ok: false,
      code: 'ILLEGAL_TRANSITION',
      message: `Cannot "${action}" an order in status "${current}"`,
    };
  }

  // One action may carry several rules split by `from` - `mark_picked_up` is
  // open to a driver out of `driver_accepted` and to staff alone out of
  // `courier_assigned`. Prefer a rule this actor can actually use, and fall back
  // to the first reachable one only to produce an accurate refusal below.
  const rule = reachable.find((candidate) => candidate.actors.includes(actor)) ?? reachable[0]!;

  if (action === 'cancel' && actor === 'customer') {
    if (!CUSTOMER_CANCELLABLE_STATUSES.includes(current)) {
      return {
        ok: false,
        code: 'FORBIDDEN_ACTOR',
        message: `A customer may only cancel an order that is ${CUSTOMER_CANCELLABLE_STATUSES.join(' or ')}`,
      };
    }
    return { ok: true, rule, to: rule.to };
  }

  if (!rule.actors.includes(actor)) {
    return {
      ok: false,
      code: 'FORBIDDEN_ACTOR',
      // The status is named because one action may be legal for this actor from
      // somewhere else: a driver may deliver, but only out of `arrived`, and
      // "you may not deliver" would send them looking for a permission problem
      // instead of the arrival tap they skipped.
      message: `Actor "${actor}" may not perform "${action}" on an order in status "${current}"`,
    };
  }

  return { ok: true, rule, to: rule.to };
}

/** Actions currently available to an actor. Drives the Employee Dashboard buttons. */
export function availableActions(current: OrderStatus, actor: OrderActor): OrderAction[] {
  return ORDER_ACTIONS.filter((action) => resolveTransition({ current, action, actor }).ok);
}

/**
 * Ordered milestones shown in the customer's tracking stepper.
 *
 * The dispatch statuses - requested, assigned, accepted, at the store, picked up
 * - collapse into a single customer-visible "preparing for dispatch" milestone.
 * Which of the branch's drivers agreed to carry an order, whether they have
 * reached the counter, and whether one of them handed it back, is the store's
 * business and not a thing to narrate to the customer.
 */
export const CUSTOMER_TRACKING_STEPS: readonly OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
];

export function customerStepIndex(status: OrderStatus): number {
  switch (status) {
    case 'pending':
      return 0;
    case 'confirmed':
      return 1;
    case 'preparing':
      return 2;
    case 'ready':
    case 'delivery_requested':
    case 'courier_assigned':
    case 'driver_accepted':
    case 'driver_at_store':
    case 'picked_up':
      return 3;
    // A driver at the door is still out for delivery as far as the stepper is
    // concerned. `arrived` earns the customer no new milestone because the
    // milestone they are waiting for is the handover, not the doorbell.
    case 'out_for_delivery':
    case 'arrived':
      return 4;
    case 'delivered':
      return 5;
    case 'cancelled':
    case 'delivery_failed':
      return -1;
  }
}

/**
 * The rule that says a transition is incomplete without a written reason.
 *
 * Read off the table rather than re-listed, so adding a rule with
 * `requiresReason` is enough to make every caller demand one.
 */
export function transitionRequiresReason(action: OrderAction): boolean {
  return TRANSITIONS.some((rule) => rule.action === action && rule.requiresReason === true);
}

export function transitionRequiresCourier(action: OrderAction): boolean {
  return TRANSITIONS.some((rule) => rule.action === action && rule.requiresCourier === true);
}
