import { Injectable } from '@nestjs/common';
import {
  DRIVER_HELD_STATUSES,
  ERROR_CODES,
  ORDER_STATUSES,
  AVAILABILITY_ON_ASSIGNMENT,
  AVAILABILITY_ON_RELEASE,
  assignmentNotification,
  availableActions,
  canCustomerCancel,
  collectsCashOnDelivery,
  computeDeliveryEarning,
  driverArrivedNotification,
  isDriverStepAlreadyDone,
  orderCancelledNotification,
  orderDeliveredNotification,
  orderUnassignedNotification,
  resolveAssignment,
  resolveAssignmentAnswer,
  resolveTransition,
  transitionRequiresReason,
  type AssignmentIntent,
  type DriverAvailability,
  type DriverEarningsDto,
  type DriverEarningsQuery,
  type DriverOrderActionInput,
  type DriverOrderQuery,
  type DriverOrderScope,
  type OrderAction,
  type OrderActionInput,
  type OrderActor,
  type OrderDto,
  type OrderQuery,
  type OrderStatsDto,
  type OrderStatsQuery,
  type OrderStatus,
  type OrderStatusEventDto,
  type Paginated,
  type PaymentMethod,
  type TopProductStat,
  type TransitionRule,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { assertBranchAccess, branchFilterFor } from '../auth/branch-scope';
import { AppException } from '../common/errors/app.exception';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service';
import { NO_LAST_KNOWN_LOCATION, TrackingService } from '../tracking/tracking.service';
import { DeliveryVerificationService, newDeliveryCode } from './delivery-verification.service';
import {
  toCustomerOrderDto,
  toDriverOrderDto,
  toOrderDto,
  toOrderStatusEventDto,
} from './orders.mapper';
import type { OrderRow } from './orders.mapper';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

const WITH_ITEMS = { items: true } as const;

/**
 * What staff and drivers read. The extra join is the courier behind the delivery
 * leg, which is how a dashboard answers "who has it and where are they up to"
 * from the order it is already showing.
 *
 * Customers read `WITH_ITEMS` instead, and the difference is deliberate: this
 * block carries the driver's name and phone number, and a customer chasing an
 * order should be talking to the branch rather than to the driver.
 */
const WITH_DELIVERY = { items: true, delivery: { include: { courier: true } } } as const;

/**
 * What a driver sees under each tab.
 *
 * `active` is the work in hand. `history` is everything that has closed out,
 * including the ones that failed and the ones the branch cancelled while the
 * driver was carrying them - a driver who drove somewhere for nothing should be
 * able to find that trip afterwards.
 *
 * `active` is `DRIVER_HELD_STATUSES` verbatim rather than a second list of the
 * same names. The two questions - which orders is this driver responsible for,
 * and which orders does their app show under "current" - have one answer, and
 * two hand-written copies of it would drift the first time the leg gains a step.
 *
 * Between them these lists name every status an order can be in *after* a
 * courier was assigned, which is the only point at which an order becomes a
 * driver's at all. Nothing before `courier_assigned` appears in either.
 */
const DRIVER_ORDER_SCOPE: Record<DriverOrderScope, readonly OrderStatus[]> = {
  active: [...DRIVER_HELD_STATUSES],
  history: ['delivered', 'delivery_failed', 'cancelled'],
};

/**
 * The actor to record against a transition made from the staff dashboards.
 *
 * Recorded verbatim rather than collapsed onto `employee`, so the order history
 * distinguishes a branch manager's cancellation from one of their staff's. The
 * three roles carry identical authority over an order in the state machine; the
 * distinction is for the audit trail, not for permission.
 *
 * Only ever reached behind `@Roles('employee', 'branch_manager', 'admin')`, so
 * the fallback is unreachable and deliberately the narrowest of the three.
 */
function staffActor(user: RequestUser): OrderActor {
  if (user.role === 'admin') return 'admin';
  if (user.role === 'branch_manager') return 'branch_manager';
  return 'employee';
}

/**
 * What to ask for when a transition is refused for want of a reason.
 *
 * Which actions need one is the state machine's business, not this file's;
 * these are only the words. An action that gains `requiresReason` without an
 * entry here still demands a reason, in more general terms.
 */
const REASON_PROMPTS: Partial<Record<OrderAction, string>> = {
  cancel: 'A reason is required so the customer can be told why.',
  mark_delivery_failed: 'Say what went wrong so the branch can decide what happens next.',
  decline_assignment: 'Say why you cannot take it, so dispatch can give it to the right driver.',
  reassign_courier: 'Say why the order is being moved, so the driver losing it has an answer.',
};

/** The courier a transition put on the delivery, for the push that follows. */
type AssignedCourier = {
  courierId: string;
  /** Null for an external courier, who has no account to notify. */
  userId: string | null;
  branchId: string;
  isReassignment: boolean;
};

/**
 * Who was carrying the order when the transaction opened.
 *
 * Read before anything in `applyTransition` mutates, because every path that
 * takes an order away from a driver - a reassignment, a cancellation, a retry -
 * erases the only record of who had it in the act of taking it. The driver who
 * most needs to be told has, by the end of the transaction, become
 * unidentifiable from the order alone.
 */
type PreviousHolder = {
  courierId: string;
  /** Null for an external courier, who has no account to notify. */
  userId: string | null;
};

/** The courier row as `SELECT ... FOR UPDATE` returns it: raw column names. */
type LockedCourier = {
  id: string;
  user_id: string | null;
  branch_id: string;
  is_active: boolean;
  deleted_at: Date | null;
  availability: DriverAvailability;
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly tracking: TrackingService,
    private readonly verification: DeliveryVerificationService,
  ) {}

  /* ------------------------------- customer ------------------------------- */

  /** A customer's own order history. Scoped by token id, never by a parameter. */
  async listForCustomer(userId: string, query: OrderQuery): Promise<Paginated<OrderDto>> {
    return this.paginate({ customerId: userId, ...dateRange(query) }, query);
  }

  async findOneForCustomer(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId: userId },
      include: WITH_ITEMS,
    });
    // Somebody else's order reads as missing: answering "forbidden" would
    // confirm the id is real.
    if (order === null) throw AppException.notFound('Order');

    // The one response in the system that carries the delivery code, and the only
    // one that could: this method has already matched the order to the signed-in
    // customer. The lookup is skipped entirely unless a driver is at the door.
    return toCustomerOrderDto(order, await this.verification.codeForCustomer(order));
  }

  /**
   * The customer's own cancellation. Separate from the staff action endpoint
   * because the rules differ: a customer is bound by both a status gate and a
   * time window, and may only ever cancel.
   */
  async cancelAsCustomer(
    userId: string,
    orderId: string,
    reason?: string | null,
  ): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId: userId },
      select: { id: true, status: true, placedAt: true },
    });
    if (order === null) throw AppException.notFound('Order');

    const windowMinutes = await this.cancellationWindowMinutes();
    const verdict = canCustomerCancel({
      status: order.status,
      placedAt: order.placedAt,
      now: new Date(),
      windowMinutes,
    });

    if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);

    return this.applyTransition({
      orderId: order.id,
      action: 'cancel',
      actor: 'customer',
      actorId: userId,
      reason: reason ?? 'Cancelled by the customer',
    });
  }

  /* --------------------------------- staff -------------------------------- */

  /** Staff order queue. Employees see only their own branch. */
  async listForStaff(user: RequestUser, query: OrderQuery): Promise<Paginated<OrderDto>> {
    const scope = branchFilterFor(user);

    // An admin may narrow to one branch; an employee's own branch is already
    // pinned and a different one would be a scope violation.
    if (query.branchId !== undefined && scope.branchId !== undefined) {
      assertBranchAccess(user, query.branchId);
    }

    const where: Prisma.OrderWhereInput = {
      ...scope,
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.customerId === undefined ? {} : { customerId: query.customerId }),
      ...(query.paymentStatus === undefined ? {} : { paymentStatus: query.paymentStatus }),
      ...(query.search === undefined
        ? {}
        : { orderNumber: { contains: query.search.toUpperCase() } }),
      ...dateRange(query),
    };

    return this.paginate(where, query, true);
  }

  async findOneForStaff(user: RequestUser, orderId: string): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: WITH_DELIVERY,
    });
    if (order === null) throw AppException.notFound('Order');
    assertBranchAccess(user, order.branchId);
    return toOrderDto(order);
  }

  /** The audit trail, in the order it happened. */
  async statusHistory(user: RequestUser, orderId: string): Promise<OrderStatusEventDto[]> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { branchId: true },
    });
    if (order === null) throw AppException.notFound('Order');
    assertBranchAccess(user, order.branchId);

    const events = await this.prisma.orderStatusEvent.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    return events.map(toOrderStatusEventDto);
  }

  /**
   * The numbers behind the Employee Dashboard's home screen and reports.
   *
   * Aggregated in SQL over the whole window. The list endpoint caps at 100 rows
   * a page, so a client that summed what it could see would quietly under-report
   * on exactly the busy days a report exists to describe.
   *
   * Revenue counts delivered orders only. Money is recognised when the goods
   * reach the customer, which also keeps a cancelled order from ever inflating
   * a branch's takings.
   */
  async statsForStaff(user: RequestUser, query: OrderStatsQuery): Promise<OrderStatsDto> {
    const scope = branchFilterFor(user);
    if (query.branchId !== undefined && scope.branchId !== undefined) {
      assertBranchAccess(user, query.branchId);
    }
    const branchId = query.branchId ?? scope.branchId ?? null;

    const where: Prisma.OrderWhereInput = {
      ...(branchId === null ? {} : { branchId }),
      ...dateRange(query),
    };
    const deliveredWhere: Prisma.OrderWhereInput = { ...where, status: 'delivered' };

    // Issued in parallel rather than as a `$transaction` tuple: Prisma's groupBy
    // loses its literal return typing inside the array overload, and a read-only
    // snapshot does not need a shared transaction to be trustworthy.
    const [byStatus, delivered, topLines] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      this.prisma.order.aggregate({
        where: deliveredWhere,
        _count: { _all: true },
        _sum: { total: true, vatAmount: true, deliveryFee: true, discountAmount: true },
      }),
      this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: { order: deliveredWhere },
        _sum: { quantity: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: 'desc' } },
        take: 5,
      }),
    ]);

    // Zero-filled so the dashboard renders every column of the flow, including
    // the empty ones - a missing status reads as "no data", not as "none today".
    const statusCounts = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0])) as Record<
      OrderStatus,
      number
    >;
    for (const row of byStatus) statusCounts[row.status] += row._count._all;

    const totalOrders = byStatus.reduce((sum, row) => sum + row._count._all, 0);
    const deliveredOrders = delivered._count._all;
    const cancelledOrders = statusCounts.cancelled;
    const revenue = delivered._sum.total ?? 0;

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      branchId,
      statusCounts,
      totalOrders,
      // Anything neither delivered nor cancelled still needs staff attention,
      // delivery_failed included: `retry_delivery` can put it back in play.
      openOrders: totalOrders - deliveredOrders - cancelledOrders,
      deliveredOrders,
      cancelledOrders,
      revenue,
      averageOrderValue: deliveredOrders === 0 ? 0 : Math.floor(revenue / deliveredOrders),
      vatCollected: delivered._sum.vatAmount ?? 0,
      deliveryFees: delivered._sum.deliveryFee ?? 0,
      discountGiven: delivered._sum.discountAmount ?? 0,
      topProducts: await this.nameTopProducts(topLines, deliveredWhere),
    };
  }

  /**
   * Puts a name on each grouped product id.
   *
   * The name comes from the order line's own snapshot rather than the live
   * product, so a report of last month still says what was actually sold.
   */
  private async nameTopProducts(
    lines: {
      productId: string;
      _sum?: { quantity?: number | null; lineTotal?: number | null };
    }[],
    deliveredWhere: Prisma.OrderWhereInput,
  ): Promise<TopProductStat[]> {
    if (lines.length === 0) return [];

    const named = await this.prisma.orderItem.findMany({
      where: { productId: { in: lines.map((line) => line.productId) }, order: deliveredWhere },
      select: { productId: true, productNameAr: true },
      distinct: ['productId'],
    });
    const names = new Map(named.map((row) => [row.productId, row.productNameAr]));

    return lines.map((line) => ({
      productId: line.productId,
      name: names.get(line.productId) ?? '',
      quantity: line._sum?.quantity ?? 0,
      revenue: line._sum?.lineTotal ?? 0,
    }));
  }

  /**
   * The single entry point for every staff status change.
   *
   * The client sends an action, never a status. The target is resolved by the
   * shared state machine, so an Employee Dashboard button and the server agree
   * on what is possible by construction.
   */
  async act(user: RequestUser, orderId: string, input: OrderActionInput): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, branchId: true },
    });
    if (order === null) throw AppException.notFound('Order');
    assertBranchAccess(user, order.branchId);

    // Read off the transition table rather than listed here, so a rule that
    // gains `requiresReason` starts demanding one without this method changing.
    if (transitionRequiresReason(input.action) && !input.reason) {
      throw AppException.validation({
        reason: [REASON_PROMPTS[input.action] ?? 'Say why, so the record explains itself.'],
      });
    }

    return this.applyTransition({
      orderId: order.id,
      action: input.action,
      actor: staffActor(user),
      actorId: user.id,
      note: input.note ?? null,
      reason: input.reason ?? null,
      courierId: input.courierId ?? null,
    });
  }

  /**
   * Hand an order to a driver, or take it off one and give it to another.
   *
   * A named method rather than another `act` body, because the two differ in
   * what they require - a reassignment is not legal without a reason - and
   * because the dispatch rules deserve a route a dispatcher's client can call
   * without assembling an action string.
   *
   * Both resolve through `applyTransition` like everything else. There is no
   * second path to `courier_assigned`.
   */
  async assignDriver(
    user: RequestUser,
    orderId: string,
    intent: AssignmentIntent,
    input: { courierId: string; reason?: string | null; note?: string | null },
  ): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, branchId: true },
    });
    if (order === null) throw AppException.notFound('Order');
    assertBranchAccess(user, order.branchId);

    return this.applyTransition({
      orderId: order.id,
      action: intent === 'assign' ? 'mark_courier_assigned' : 'reassign_courier',
      actor: staffActor(user),
      actorId: user.id,
      note: input.note ?? null,
      reason: input.reason ?? null,
      courierId: input.courierId,
    });
  }

  /** What this actor could do next. Drives the dashboard's buttons. */
  async allowedActions(user: RequestUser, orderId: string): Promise<OrderAction[]> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, branchId: true },
    });
    if (order === null) throw AppException.notFound('Order');
    assertBranchAccess(user, order.branchId);

    return availableActions(order.status, staffActor(user));
  }

  /* -------------------------------- driver -------------------------------- */

  /**
   * A driver's own work. Scoped by the courier id the guard resolved from the
   * session, never by anything the request carried.
   *
   * `DRIVER_ORDER_SCOPE` is the whole of the filter besides that ownership: a
   * driver sees the orders they are carrying, or the ones they have finished.
   * There is no branch filter here and there must not be one - a driver's reach
   * is their own deliveries, which is narrower than a branch, not equal to it.
   *
   * Mapped through `toDriverOrderDto`, which withholds the customer's phone
   * number on anything that is no longer live work. This list is the one place
   * it would otherwise be worth harvesting: ownership scoping stops a driver
   * reading somebody else's customers, and nothing but the mapper stops them
   * paging through their own.
   */
  async listForDriver(
    driver: RequestDriver,
    query: DriverOrderQuery,
  ): Promise<Paginated<OrderDto>> {
    return this.paginate(
      {
        delivery: { courierId: driver.id },
        status: { in: [...DRIVER_ORDER_SCOPE[query.scope]] },
      },
      // The shared pagination path also honours `query.status`, which would let
      // a client name a status from the other scope and read across the split.
      // Driver queries carry no status, and passing only page and limit keeps it
      // that way if the schema ever grows one.
      { page: query.page, limit: query.limit },
      true,
      toDriverOrderDto,
    );
  }

  async findOneForDriver(driver: RequestDriver, orderId: string): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, delivery: { courierId: driver.id } },
      include: WITH_DELIVERY,
    });
    // Another driver's order reads as missing, exactly as another customer's
    // does. A 403 here would confirm that the id names a real delivery.
    if (order === null) throw AppException.notFound('Order');
    return toDriverOrderDto(order);
  }

  /**
   * Every delivery step a driver may report, including answering an assignment.
   *
   * This is not a second state machine. It resolves through `applyTransition`
   * like every other status change, so the row is still locked, the audit event
   * is still written, and an action the shared machine does not grant a driver
   * is still refused - twice over, since `driverOrderActionSchema` cannot even
   * name `cancel` or `mark_courier_assigned`.
   *
   * Two things happen ahead of the lock, and neither is a second authority.
   *
   * `isDriverStepAlreadyDone` answers a repeated tap with the order itself. A
   * driver reports reaching the counter, the reply dies in the dead spot every
   * concrete loading bay has, and they tap again; the table would refuse the
   * second tap, and a red banner about an order that is in fact proceeding will
   * send them to find a member of staff about nothing. This is a read of
   * committed state, not a licence to skip a step: a driver who never reported
   * the step gets `false` and is refused below.
   *
   * `resolveAssignmentAnswer` then covers what a replay is not - an order that
   * was cancelled or taken back while the driver was deciding - and exists to
   * say which of those happened rather than to permit anything.
   *
   * The transaction below remains the only thing that can move an order, and it
   * re-reads the status under the lock regardless of what either of these saw.
   */
  async actAsDriver(
    driver: RequestDriver,
    actorId: string,
    orderId: string,
    input: DriverOrderActionInput,
  ): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, delivery: { courierId: driver.id } },
      select: { id: true, status: true },
    });
    if (order === null) throw AppException.notFound('Order');

    // Asked before the assignment check, not after, so that a double-tapped
    // "accept" is answered exactly as a double-tapped "picked up" is. The order
    // came back, the driver carries on. What remains for `resolveAssignmentAnswer`
    // below is the case a replay is not: an order that went somewhere else
    // entirely while the driver was deciding.
    if (isDriverStepAlreadyDone({ current: order.status, action: input.action })) {
      return this.findOneForDriver(driver, order.id);
    }

    if (input.action === 'accept_assignment' || input.action === 'decline_assignment') {
      const verdict = resolveAssignmentAnswer({
        status: order.status,
        // The query above already matched on this driver's courier id, so an
        // order that is no longer theirs reads as missing rather than reaching
        // here. Passing `true` states that rather than re-deriving it.
        //
        // That is true of the instant the query ran and no later, which is why
        // `byCourierId` below re-checks it under the lock: this pre-check exists
        // to produce the right *message* for a driver answering an assignment
        // that has moved on, not to be the authority on who holds the order.
        isAssignedDriver: true,
      });
      if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);
    }

    if (transitionRequiresReason(input.action) && !input.reason) {
      throw AppException.validation({
        reason: [REASON_PROMPTS[input.action] ?? 'Say why, so the branch knows what happened.'],
      });
    }

    const deliveryCodeVerified = await this.verifyDeliveryCodeIfRequired(order, input);

    return this.applyTransition({
      orderId: order.id,
      action: input.action,
      actor: 'driver',
      actorId,
      note: input.note ?? null,
      reason: input.reason ?? null,
      deliveryCodeVerified,
      byCourierId: driver.id,
      // The answer to a delivered or failed step is an order that has stopped
      // being live work, so it is redacted the same as the history tab would
      // be. A driver who has just handed the bag over does not need the number
      // carried back to them in the receipt.
      map: toDriverOrderDto,
    });
  }

  /**
   * Spends the customer's code, if this step is one the code grants.
   *
   * Which steps those are is read off the transition table rather than listed
   * here, so the rule lives in one place: resolving the driver's rule for the
   * status the order is in answers "does this particular move need a witness".
   *
   * This runs *ahead* of the row lock, and that is the awkward part of the design
   * rather than an oversight. A guess has to be counted even when the request is
   * refused, so it cannot be inside a transaction that rolls back; and the
   * transaction cannot trust what happened out here, so it asserts the
   * verification again under the lock. The cost is a code spent on an order that
   * was cancelled in the same half-second, which asks a driver for a new code.
   * The alternative is a brute-force cap that resets itself on every wrong
   * answer, which is no cap at all.
   *
   * A refusal here is the pure state machine's refusal, not a second opinion: an
   * action the table does not grant this driver from this status is left entirely
   * to `applyTransition` to turn down, with the proper code.
   */
  private async verifyDeliveryCodeIfRequired(
    order: { id: string; status: OrderStatus },
    input: DriverOrderActionInput,
  ): Promise<boolean> {
    const preview = resolveTransition({
      current: order.status,
      action: input.action,
      actor: 'driver',
    });
    if (!preview.ok || preview.rule.requiresDeliveryCode !== true) return false;

    if (input.deliveryCode === undefined) {
      throw AppException.validation({
        deliveryCode: ['Ask the customer for the code shown in their app.'],
      });
    }

    await this.verification.consume(order.id, input.deliveryCode);
    return true;
  }

  /**
   * What a driver has earned and what they are holding.
   *
   * Aggregated in SQL over delivered orders this driver actually carried. The
   * two sums are not the same kind of thing: `deliveryFees` is the store's
   * delivery income on those orders and is the basis for paying the driver;
   * `codCollected` is cash in their pocket that belongs to the store, so it is a
   * debt to reconcile at the end of a shift. Nothing adds them together, here or
   * in the app.
   */
  async earningsForDriver(
    driver: RequestDriver,
    query: DriverEarningsQuery,
  ): Promise<DriverEarningsDto> {
    const where: Prisma.OrderWhereInput = {
      delivery: { courierId: driver.id },
      status: 'delivered',
      ...(query.from === undefined && query.to === undefined
        ? {}
        : {
            // Ranged on `deliveredAt`, not `placedAt`. A driver is paid for the
            // day they carried the order, and an order placed before midnight
            // and delivered after belongs to the shift that delivered it.
            deliveredAt: {
              ...(query.from === undefined ? {} : { gte: new Date(query.from) }),
              ...(query.to === undefined ? {} : { lte: new Date(query.to) }),
            },
          }),
    };

    const [delivered, cash] = await Promise.all([
      this.prisma.order.aggregate({
        where,
        _count: { _all: true },
        _sum: { deliveryFee: true, total: true },
      }),
      // Only cash orders are a debt. A card order was settled by the provider
      // before the driver ever touched it, so counting its total here would ask
      // them to hand over money nobody gave them.
      this.prisma.order.aggregate({
        where: { ...where, paymentMethod: 'cod' },
        _sum: { total: true },
      }),
    ]);

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      deliveredOrders: delivered._count._all,
      deliveryFees: delivered._sum.deliveryFee ?? 0,
      codCollected: cash._sum.total ?? 0,
      orderValue: delivered._sum.total ?? 0,
    };
  }

  /* -------------------------------- internals ------------------------------ */

  /**
   * Applies one transition atomically.
   *
   * The order row is locked and its status re-read inside the transaction, so
   * two employees pressing the same button at the same moment cannot both
   * succeed and produce two status events for one change.
   */
  private async applyTransition(params: {
    orderId: string;
    action: OrderAction;
    actor: OrderActor;
    actorId: string;
    note?: string | null;
    reason?: string | null;
    courierId?: string | null;
    /**
     * True when the caller has already spent the customer's code on this step.
     *
     * Passed in rather than checked here because counting a wrong guess cannot
     * happen inside this transaction - see `verifyDeliveryCodeIfRequired`. What
     * happens here is the assertion: a rule that requires a code and a caller who
     * did not present one is refused under the lock, so the pre-check is a place
     * the work is done and never the place the decision is made.
     */
    deliveryCodeVerified?: boolean;
    /**
     * The courier the caller must still be on, re-checked under the lock.
     *
     * Set only for a driver's own steps, where ownership was established by a
     * query that ran before the lock was taken. That gap is real: a dispatcher
     * reassigning the order in the same instant commits between the two, and the
     * driver's request then arrives holding an ownership answer that is no longer
     * true. Without this it would stamp `acceptedAt` on the new driver's leg -
     * `recordDeliveryLeg` matches on the order, not the courier - and tell the
     * branch that somebody who has never seen the order has accepted it.
     */
    byCourierId?: string;
    /** How the saved order is rendered back. Drivers get the redacting mapper. */
    map?: (row: OrderRow) => OrderDto;
  }): Promise<OrderDto> {
    // Read before the lock is taken, because it is a cached settings read that
    // touches a different table and holding a row lock across it would serialise
    // every delivery in the branch behind one cache miss. The figure is only
    // *used* on a handover; it is fetched unconditionally because asking after
    // the status is known would mean a round trip inside the transaction.
    const compensation = await this.settings.driverCompensation();

    const committed = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          status: OrderStatus;
          payment_method: PaymentMethod;
          total: number;
          delivery_fee: number;
          branch_id: string;
        }>
      >`
        SELECT status, payment_method, total, delivery_fee, branch_id
        FROM orders WHERE id = ${params.orderId}::uuid
        FOR UPDATE
      `;
      const current = locked[0];
      if (current === undefined) throw AppException.notFound('Order');

      const outcome = resolveTransition({
        current: current.status,
        action: params.action,
        actor: params.actor,
      });

      if (!outcome.ok) throw transitionException(outcome.code, outcome.message);

      if (outcome.rule.requiresDeliveryCode === true && params.deliveryCodeVerified !== true) {
        throw AppException.badRequest(
          ERROR_CODES.OTP_INVALID,
          'Ask the customer for the code shown in their app.',
        );
      }

      // Taken before the first write, for the reason on `PreviousHolder`. It is
      // read unconditionally rather than only on the actions that strand a
      // driver: deciding here which transitions those are would put the rule in
      // two places, and the read is one indexed row inside a transaction that
      // is already doing several.
      const holder = await this.holderOf(tx, params.orderId);

      // The same answer a driver gets for an order that was never theirs. By the
      // time this runs the order has already been taken off them, so "no such
      // order" is both the honest reply and the one that tells the app to drop
      // the job off the screen rather than retry it.
      if (params.byCourierId !== undefined && holder?.courierId !== params.byCourierId) {
        throw AppException.notFound('Order');
      }

      const now = new Date();
      const data: Prisma.OrderUncheckedUpdateInput = { status: outcome.to };

      // `deliveredAt` and nothing else. `paymentStatus` deliberately does not move
      // for a cash order here, which is a change from how this used to work: the
      // bag changing hands and the business having the money are two events, and
      // the amount of cash the driver is now carrying is recorded on the delivery
      // leg as the debt it actually is.
      if (outcome.to === 'delivered') data.deliveredAt = now;

      if (outcome.to === 'cancelled') {
        data.cancelledAt = now;
        data.cancellationReason = params.reason ?? null;
      }

      await tx.order.update({ where: { id: params.orderId }, data });

      const leg = await this.recordDeliveryLeg(tx, {
        orderId: params.orderId,
        action: params.action,
        rule: outcome.rule,
        from: current.status,
        to: outcome.to,
        courierId: params.courierId ?? null,
        reason: params.reason ?? null,
        note: params.note ?? null,
        cashToCollect: collectsCashOnDelivery(current.payment_method) ? current.total : null,
        deliveryCodeVerified: params.deliveryCodeVerified === true,
        branchId: current.branch_id,
        // Computed from the order's own fee and the rate in force at this
        // instant, then stored. Snapshotted rather than derived on read for the
        // same reason the VAT rate is: a pay figure that moves when somebody
        // edits a setting is a pay figure nobody can defend in a dispute.
        driverEarning: computeDeliveryEarning({
          deliveryFee: current.delivery_fee,
          compensation,
        }),
        now,
      });

      await this.releaseDriver(tx, { orderId: params.orderId, to: outcome.to, now });

      if (outcome.rule.restocks === true) {
        await this.restock(tx, params.orderId, params.actorId);
      }

      await tx.orderStatusEvent.create({
        data: {
          orderId: params.orderId,
          fromStatus: current.status,
          toStatus: outcome.to,
          actorId: params.actorId,
          actorRole: params.actor === 'system' ? 'system' : params.actor,
          note: noteFor(outcome.rule, params),
        },
      });

      // The statuses travel out with the leg because the tracking window is
      // defined by them, and `current.status` exists only in here.
      return { leg, from: current.status, to: outcome.to, holder };
    });

    // `WITH_DELIVERY` unconditionally, including on the customer's own
    // cancellation. That is safe rather than sloppy: a customer may only cancel
    // from `pending` or `confirmed`, and a delivery leg is not created until
    // `request_store_delivery` out of `ready`, so there is no courier to leak.
    const saved = await this.prisma.order.findUniqueOrThrow({
      where: { id: params.orderId },
      include: WITH_DELIVERY,
    });

    // Pushed here, after the commit, and never from inside the transaction. A
    // notification sent from within would ring a driver's phone about an
    // assignment that a later statement then rolled back - and unlike a database
    // write, a buzz cannot be taken back.
    if (committed.leg !== null) await this.notifyAssignedDriver(saved, committed.leg);

    // Second, and always second. If one driver is gaining the order and another
    // is losing it, the gaining driver is the one whose phone should buzz first
    // - they are the one who has to start driving.
    await this.notifyDriverWhoLostTheOrder(saved, {
      to: committed.to,
      reason: params.reason ?? null,
      holder: committed.holder,
      assigned: committed.leg,
    });

    await this.notifyCustomerOfHandover(saved, committed.to);

    // Same reason, and a sharper one: this opens and closes the customer's live
    // map. Announcing from inside the transaction could put a driver on a
    // customer's screen for an order that never committed.
    await this.tracking.onOrderStatusChanged({
      orderId: params.orderId,
      from: committed.from,
      to: committed.to,
    });

    return (params.map ?? toOrderDto)(saved);
  }

  /**
   * Tells the customer the driver is outside, and then that it is over.
   *
   * The arrival push carries no code. A notification renders on a locked handset
   * to whoever is holding it, which is the least private surface the product has,
   * and a delivery code there would be readable by the person who picked the phone
   * up off the table - defeating the one thing the code exists to prove. So it says
   * come and look; the code is behind the lock, on the order screen.
   *
   * Dedupe does the rest of the work. The arrival key carries the arrival instant,
   * so a driver who gives up and is sent back buzzes the customer again, which is
   * exactly right; the delivered key is the order alone, because an order is
   * delivered once.
   */
  private async notifyCustomerOfHandover(
    order: {
      id: string;
      orderNumber: string;
      customerId: string;
      delivery?: { arrivedAt: Date | null } | null;
    },
    to: OrderStatus,
  ): Promise<void> {
    if (to === 'arrived') {
      // The leg's own stamp, never a fresh clock. The key is built from it, so a
      // retry that re-enters this path has to produce the key it produced the
      // first time or the suppression is worthless. No leg means nothing arrived.
      const arrivedAt = order.delivery?.arrivedAt;
      if (arrivedAt === null || arrivedAt === undefined) return;

      await this.notifications.notify(
        order.customerId,
        driverArrivedNotification({
          orderId: order.id,
          orderNumber: order.orderNumber,
          arrivedAt,
        }),
      );
      return;
    }

    if (to === 'delivered') {
      await this.notifications.notify(
        order.customerId,
        orderDeliveredNotification({ orderId: order.id, orderNumber: order.orderNumber }),
      );
    }
  }

  /**
   * Tells a driver an order is theirs.
   *
   * Best effort by construction: the assignment is already committed and the
   * order is already in the driver's list. Nothing here can fail in a way the
   * dispatcher needs to hear about, so nothing here throws.
   */
  private async notifyAssignedDriver(
    order: {
      id: string;
      orderNumber: string;
      branchId: string;
      total: number;
      paymentMethod: PaymentMethod;
      shipDistrict: string | null;
      shipCity: string | null;
    },
    assigned: AssignedCourier,
  ): Promise<void> {
    // An external courier has no account to notify. The employee who dispatched
    // them is expected to have picked up a phone.
    if (assigned.userId === null) return;

    const branch = await this.prisma.branch.findUnique({
      where: { id: order.branchId },
      select: { nameAr: true },
    });

    await this.notifications.notify(
      assigned.userId,
      assignmentNotification({
        orderId: order.id,
        orderNumber: order.orderNumber,
        courierId: assigned.courierId,
        branchName: branch?.nameAr ?? '',
        // District first, city as the fallback. Never the street: see the
        // payload builder for why a lock screen gets the coarser answer.
        customerArea: order.shipDistrict ?? order.shipCity ?? '',
        total: order.total,
        paymentMethod: order.paymentMethod,
        isReassignment: assigned.isReassignment,
      }),
    );
  }

  /**
   * Tells a driver to stop driving.
   *
   * Every other notification in this file is news about work somebody has. This
   * one is the only message whose *absence* costs anybody anything: a driver
   * whose order was reassigned or cancelled while they were in the car has an
   * order on their screen, an address in their head and no reason to doubt
   * either. They arrive at a door the shop has already refunded. The push is
   * what stops that trip, which is why it is a push and not a thing they would
   * find out at the next pull-to-refresh.
   *
   * Two situations, told apart by what replaced them rather than by the action
   * name - which keeps this correct when a new action gains `requiresCourier`:
   *
   * - A cancellation. Nobody is carrying it now. Said whatever the holder's
   *   place in the delivery was, because `cancel` is legal while a driver is on
   *   the road and that is exactly the case worth a buzz.
   * - A different courier is on the leg. The order has moved, and the reason
   *   the dispatcher typed travels with it: `reassign_courier` requires one
   *   precisely so this message is not "your order is gone, no explanation".
   *
   * Silent when the two couriers are the same record. Re-assigning an order to
   * the driver who already has it is a legal no-op a dispatcher reaches by
   * double-clicking, and "you have lost this order" followed by "you have been
   * given this order" would be a worse answer than nothing.
   *
   * An external courier has no account and hears nothing, as everywhere else.
   */
  private async notifyDriverWhoLostTheOrder(
    order: {
      id: string;
      orderNumber: string;
      delivery?: { assignedAt: Date | null } | null;
    },
    ctx: {
      to: OrderStatus;
      reason: string | null;
      holder: PreviousHolder | null;
      assigned: AssignedCourier | null;
    },
  ): Promise<void> {
    const holder = ctx.holder;
    if (holder === null || holder.userId === null) return;

    if (ctx.to === 'cancelled') {
      await this.notifications.notify(
        holder.userId,
        orderCancelledNotification({
          orderId: order.id,
          orderNumber: order.orderNumber,
          courierId: holder.courierId,
          reason: ctx.reason,
        }),
      );
      return;
    }

    if (ctx.assigned === null || ctx.assigned.courierId === holder.courierId) return;

    // The committed assignment stamp, never a fresh clock, for the same reason
    // the arrival push reads `arrivedAt`: the dedupe key is built from it, and a
    // retry through this path has to produce the key it produced the first time
    // or the suppression is decorative. The leg was just written, so this is
    // null only if the row vanished underneath us.
    const reassignedAt = order.delivery?.assignedAt;
    if (reassignedAt === null || reassignedAt === undefined) return;

    await this.notifications.notify(
      holder.userId,
      orderUnassignedNotification({
        orderId: order.id,
        orderNumber: order.orderNumber,
        courierId: holder.courierId,
        reason: ctx.reason,
        reassignedAt,
      }),
    );
  }

  /** Who is on the delivery leg right now, with their account if they have one. */
  private async holderOf(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<PreviousHolder | null> {
    const delivery = await tx.delivery.findUnique({
      where: { orderId },
      select: { courierId: true, courier: { select: { userId: true } } },
    });
    if (delivery?.courierId == null) return null;

    return { courierId: delivery.courierId, userId: delivery.courier?.userId ?? null };
  }

  /**
   * Writes the delivery leg as the order advances.
   *
   * Everything up to the hand-over is stamped by branch staff. The steps after
   * it - picked up, on the road, delivered, failed - are stamped by whoever
   * reported them, which is the driver when the assigned courier has an app and
   * still an employee when they do not. The columns are the same either way, so
   * a branch that dispatches external couriers sees exactly what it saw before
   * this module existed.
   *
   * `atStoreAt` is the one exception and is always the driver's own: nobody else
   * may report it, so an external rider's leg simply has none.
   *
   * Two of the steps do more than stamp a column. Arriving mints the code the
   * customer is about to read out, so that the code's life and the visit's life
   * are the same thing. Delivering writes the proof of the handover, and it has
   * to happen here rather than afterwards because the position it copies is
   * erased moments later by `releaseDriver`.
   */
  private async recordDeliveryLeg(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      action: OrderAction;
      rule: TransitionRule;
      from: OrderStatus;
      to: OrderStatus;
      courierId: string | null;
      reason: string | null;
      /** The driver's free-text note, kept as the recipient note on a handover. */
      note: string | null;
      /** Halalas the driver is taking in hand, on a cash order and nowhere else. */
      cashToCollect: number | null;
      /** Whether the customer's code was actually spent to get here. */
      deliveryCodeVerified: boolean;
      /** The order's branch, so a cash record can be filed without a second read. */
      branchId: string;
      /** Halalas the business owes the driver for this delivery, at today's rate. */
      driverEarning: number;
      now: Date;
    },
  ): Promise<AssignedCourier | null> {
    if (params.action === 'request_store_delivery') {
      await tx.delivery.upsert({
        where: { orderId: params.orderId },
        create: { orderId: params.orderId, requestedAt: params.now },
        // A retried delivery reuses the leg rather than losing its history.
        update: { requestedAt: params.now, failedAt: null, failureReason: null },
      });
      return null;
    }

    if (params.action === 'retry_delivery') {
      await tx.delivery.updateMany({
        where: { orderId: params.orderId },
        data: {
          failedAt: null,
          failureReason: null,
          // `courierId` is cleared alongside `assignedAt`, which it was not
          // before. Leaving it set used to be merely untidy; now it decides who
          // may read the order, and a driver whose delivery has been taken back
          // for re-dispatch should not keep reading the customer's address. The
          // audit trail of who had it and why it failed lives in the status
          // events, which this does not touch.
          courierId: null,
          assignedAt: null,
          acceptedAt: null,
          atStoreAt: null,
          pickedUpAt: null,
          // And where the last driver was, for the same reason. These five
          // columns mean "where the courier carrying this is", and there is no
          // longer a courier carrying it.
          ...NO_LAST_KNOWN_LOCATION,
        },
      });
      return null;
    }

    if (params.rule.requiresCourier === true) {
      return this.assignCourier(tx, params);
    }

    if (params.action === 'decline_assignment') {
      await this.handBack(tx, params);
      return null;
    }

    if (params.action === 'mark_delivered') {
      await this.recordHandover(tx, params);
      return null;
    }

    const stamp: Partial<Record<OrderAction, Prisma.DeliveryUpdateInput>> = {
      accept_assignment: { acceptedAt: params.now },
      mark_at_store: { atStoreAt: params.now },
      mark_picked_up: { pickedUpAt: params.now },
      mark_out_for_delivery: { dispatchedAt: params.now },
      // Arriving is also when the code is minted, in the same write as the
      // timestamp that justifies it. A code that outlives one visit is a code
      // somebody can read off an old screen, so every arrival gets its own -
      // including an arrival reported after a failed attempt and a retry.
      mark_arrived: { arrivedAt: params.now, ...newDeliveryCode(params.now) },
      mark_delivery_failed: { failedAt: params.now, failureReason: params.reason },
    };

    const data = stamp[params.action];
    if (data === undefined) return null;

    // updateMany, not update: a pickup order has no delivery leg to stamp, and
    // that is not an error.
    await tx.delivery.updateMany({ where: { orderId: params.orderId }, data });
    return null;
  }

  /**
   * The handover itself: what happened, who witnessed it, and what the driver is
   * now carrying.
   *
   * Four facts, and each is here because it answers a question somebody actually
   * asks a fortnight later.
   *
   * `verifiedAt` is the witness, and it is written only when the customer's code
   * was really spent. A branch closing out a delivery by hand leaves it null
   * forever, which is the whole point: "delivered" and "delivered with the
   * customer confirming it" must stay two different readings of the same row.
   *
   * The position is copied, not collected. It is the last fix live tracking
   * already wrote, taken on its way out - `releaseDriver` runs moments after this
   * and blanks those columns - and left null when the phone never reported one,
   * because a proof that fills its own gaps from the delivery address is worse
   * than a proof with a gap in it.
   *
   * The cash is recorded as a figure, not a payment. `paymentStatus` is not
   * touched by this method or its caller.
   *
   * And the code is spent: cleared here so the one on the customer's screen
   * cannot be read out a second time by anybody who still has the screen open.
   */
  private async recordHandover(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      note: string | null;
      cashToCollect: number | null;
      deliveryCodeVerified: boolean;
      branchId: string;
      driverEarning: number;
      now: Date;
    },
  ): Promise<void> {
    const leg = await tx.delivery.findUnique({
      where: { orderId: params.orderId },
      select: { id: true, courierId: true, lastLatitude: true, lastLongitude: true },
    });
    // A pickup order handed over at the counter. There is no leg, and a delivery
    // proof for a delivery that never happened would be a fiction.
    if (leg === null) return;

    await tx.delivery.update({
      where: { id: leg.id },
      data: {
        deliveredAt: params.now,
        verifiedAt: params.deliveryCodeVerified ? params.now : null,
        proofLatitude: leg.lastLatitude,
        proofLongitude: leg.lastLongitude,
        recipientNote: params.note,
        codCollectedAmount: params.cashToCollect,
        driverEarning: params.driverEarning,
        verificationCode: null,
      },
    });

    await this.recordCashCollection(tx, { ...params, courierId: leg.courierId });
  }

  /**
   * Files the cash the driver is now carrying as a debt to the branch.
   *
   * A separate row rather than a column on the order, because the question it
   * answers is not the order's. `Order.paymentStatus` says whether the business
   * has been paid; this says which named person is holding the notes, and the
   * gap between those two is the entire reason a courier operation loses money
   * quietly. A delivered cash order is delivered, unpaid and owed at the same
   * time, and a status column has to choose one of the three.
   *
   * Written in the same transaction as the delivery, so there is no instant in
   * which the system believes an order was handed over and has no record of its
   * cash. The unique index on `orderId` is what makes the pair safe under retry:
   * if this somehow ran twice the second insert would fail and take the whole
   * transition with it, rather than filing two claims on one set of notes.
   *
   * Nothing is written for a card order. The provider settled it before the
   * driver touched the bag, so a collection row would be a debt nobody owes -
   * and it would land on the branch's chase list at midnight.
   *
   * An external courier - a leg with no `courierId` - also writes nothing, and
   * that is not a hole. `courierId` is the column this record is recovered
   * against; a collection attributed to nobody could never be settled, so it
   * would sit on the outstanding list forever accusing an empty chair. Cash
   * taken by a third-party provider is reconciled with that provider, which is
   * a different arrangement and not this table's business.
   */
  private async recordCashCollection(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      courierId: string | null;
      branchId: string;
      cashToCollect: number | null;
      now: Date;
    },
  ): Promise<void> {
    if (params.cashToCollect === null || params.courierId === null) return;

    await tx.codCollection.create({
      data: {
        orderId: params.orderId,
        branchId: params.branchId,
        courierId: params.courierId,
        // Expected and collected are both the order total, and they are both
        // stored. They are equal on every ordinary handover; the figures are
        // kept apart so that the day a driver reports a short count there is
        // somewhere honest to put it, rather than one number that has to lie.
        expectedAmount: params.cashToCollect,
        collectedAmount: params.cashToCollect,
        collectedAt: params.now,
      },
    });
  }

  /**
   * Puts a named courier on the delivery, for both `mark_courier_assigned` and
   * `reassign_courier`.
   *
   * Two rows are locked here and the order in which they are taken is not
   * negotiable. The order row was already locked by `applyTransition`; the
   * courier row is locked second, so every path through this service takes
   * order-then-courier and two concurrent dispatches can never hold each other's
   * next lock.
   *
   * Locking the courier at all is what stops a subtler race than the one the
   * brief names. Two *different* orders assigned to the same online driver at
   * the same instant lock different order rows, so neither blocks the other;
   * without this both would read `online`, both would pass the availability
   * check, and both would write `busy`, leaving a driver holding two orders in a
   * system whose entire dispatch model says they may hold one.
   */
  private async assignCourier(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      action: OrderAction;
      from: OrderStatus;
      courierId: string | null;
      now: Date;
    },
  ): Promise<AssignedCourier | null> {
    if (params.courierId === null) {
      throw AppException.validation({
        courierId: ['Name the courier who is taking this order.'],
      });
    }

    const order = await tx.order.findUniqueOrThrow({
      where: { id: params.orderId },
      select: { branchId: true, fulfillmentType: true },
    });

    const delivery = await tx.delivery.findUnique({
      where: { orderId: params.orderId },
      select: { courierId: true },
    });

    const locked = await tx.$queryRaw<Array<LockedCourier>>`
      SELECT id, user_id, branch_id, is_active, deleted_at, availability
      FROM couriers WHERE id = ${params.courierId}::uuid
      FOR UPDATE
    `;
    const courier = locked[0];
    // A soft-deleted courier is treated as absent rather than inactive: the row
    // is retained only so old orders still name who carried them.
    if (courier === undefined || courier.deleted_at !== null) {
      throw AppException.notFound('Courier');
    }

    // Every "backend must validate" rule in one pure call, shared verbatim with
    // the dashboard that greys the driver out before the dispatcher clicks.
    const verdict = resolveAssignment({
      order: {
        status: params.from,
        branchId: order.branchId,
        fulfillmentType: order.fulfillmentType,
        currentCourierId: delivery?.courierId ?? null,
      },
      courier: {
        id: courier.id,
        branchId: courier.branch_id,
        isActive: courier.is_active,
        // A courier with no user account is an external company's rider: no app,
        // no shift, and no availability for us to consult.
        hasLogin: courier.user_id !== null,
        availability: courier.availability,
      },
      intent: params.action === 'reassign_courier' ? 'reassign' : 'assign',
    });
    if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);

    // The driver losing the order is handed back to the pool in the same
    // transaction that takes it from them, so there is no instant in which the
    // system believes two drivers are carrying it.
    if (delivery?.courierId != null && delivery.courierId !== courier.id) {
      await this.releaseCourier(tx, delivery.courierId, params.now);
    }

    if (courier.user_id !== null) {
      await tx.courier.update({
        where: { id: courier.id },
        data: {
          availability: AVAILABILITY_ON_ASSIGNMENT,
          availabilityChangedAt: params.now,
        },
      });
    }

    await tx.delivery.update({
      where: { orderId: params.orderId },
      data: {
        courierId: courier.id,
        assignedAt: params.now,
        // A reassignment starts the acknowledgement over: the new driver has not
        // accepted anything yet, and leaving the previous driver's acceptedAt in
        // place would say they had. The same goes for atStoreAt, which is now
        // reachable before a reassignment - one rider at the counter does not
        // put the next one there.
        acceptedAt: null,
        atStoreAt: null,
        // And any position the outgoing driver left behind. Reassignment is only
        // legal before dispatch, so there is rarely one to clear - but "rarely"
        // is not "never", and a stale dot under a new driver's name is exactly
        // the lie this feature exists to avoid.
        ...NO_LAST_KNOWN_LOCATION,
      },
    });

    return {
      courierId: courier.id,
      userId: courier.user_id,
      branchId: courier.branch_id,
      isReassignment: params.action === 'reassign_courier',
    };
  }

  /**
   * A driver handing an assignment back.
   *
   * The courier is cleared off the leg, not merely released, because the order
   * is going back to the dispatch queue where anybody may pick it up - and
   * leaving the id there would let a driver who declined keep reading the
   * customer's address. The count is what the queue sorts by: an order three
   * drivers have refused usually has something wrong with it, and a dispatcher
   * should see that without opening the history.
   */
  private async handBack(
    tx: Prisma.TransactionClient,
    params: { orderId: string; reason: string | null; now: Date },
  ): Promise<void> {
    const delivery = await tx.delivery.findUnique({
      where: { orderId: params.orderId },
      select: { courierId: true },
    });
    if (delivery?.courierId != null) {
      await this.releaseCourier(tx, delivery.courierId, params.now);
    }

    await tx.delivery.updateMany({
      where: { orderId: params.orderId },
      data: {
        courierId: null,
        assignedAt: null,
        acceptedAt: null,
        atStoreAt: null,
        ...NO_LAST_KNOWN_LOCATION,
        declineCount: { increment: 1 },
        lastDeclineReason: params.reason,
      },
    });
  }

  /**
   * Hands a driver back to the pool once the order stops being theirs.
   *
   * Delivered, failed and cancelled all release, because all three mean the
   * driver is no longer carrying it - a branch that cancels an order out from
   * under someone must not leave them `busy` and unreachable by dispatch.
   *
   * `busy -> online`, never `busy -> offline`. Finishing a delivery is not going
   * home, and a server that decided otherwise would be doing exactly what the
   * rest of this design refuses to do: inferring a driver's intent from an event
   * rather than waiting to be told. Only the driver ends a shift.
   *
   * The update is conditioned on `availability: 'busy'`, so a driver who was
   * never marked busy - an external courier, or one released already by another
   * path - is left exactly as they are.
   */
  private async releaseDriver(
    tx: Prisma.TransactionClient,
    params: { orderId: string; to: OrderStatus; now: Date },
  ): Promise<void> {
    if (params.to !== 'delivered' && params.to !== 'delivery_failed' && params.to !== 'cancelled') {
      return;
    }

    const delivery = await tx.delivery.findUnique({
      where: { orderId: params.orderId },
      select: { courierId: true },
    });
    if (delivery?.courierId == null) return;

    await this.releaseCourier(tx, delivery.courierId, params.now);
  }

  /**
   * `busy -> online`, for one courier.
   *
   * Conditioned on `availability: 'busy'`, so a driver who was never marked busy
   * - an external courier, or one released already by another path - is left
   * exactly as they are. Never `busy -> offline`: only the driver ends a shift.
   */
  private async releaseCourier(
    tx: Prisma.TransactionClient,
    courierId: string,
    now: Date,
  ): Promise<void> {
    await tx.courier.updateMany({
      where: { id: courierId, userId: { not: null }, availability: 'busy' },
      data: { availability: AVAILABILITY_ON_RELEASE, availabilityChangedAt: now },
    });
  }

  /**
   * Returns a cancelled order's stock to the shelf.
   *
   * Driven by the inventory movements the order actually wrote, not by its item
   * rows, so exactly what was taken is what comes back even if the catalogue has
   * changed since. Guarded against running twice, because a second restock would
   * invent stock that never existed.
   */
  private async restock(
    tx: Prisma.TransactionClient,
    orderId: string,
    actorId: string,
  ): Promise<void> {
    const alreadyReturned = await tx.inventoryMovement.count({
      where: { orderId, reason: 'order_cancelled' },
    });
    if (alreadyReturned > 0) return;

    const taken = await tx.inventoryMovement.findMany({
      where: { orderId, reason: 'order_placed' },
      orderBy: { productId: 'asc' },
    });

    for (const movement of taken) {
      const rows = await tx.$queryRaw<Array<{ id: string; stock_quantity: number }>>`
        SELECT id, stock_quantity FROM branch_products
        WHERE branch_id = ${movement.branchId}::uuid
          AND product_id = ${movement.productId}::uuid
        FOR UPDATE
      `;
      const shelf = rows[0];
      // A shelf row that has since been removed has nowhere to return stock to.
      if (shelf === undefined) continue;

      await this.inventory.applyLockedDelta(tx, {
        branchProductId: shelf.id,
        branchId: movement.branchId,
        productId: movement.productId,
        before: shelf.stock_quantity,
        delta: -movement.delta,
        reason: 'order_cancelled',
        actorId,
        orderId,
      });
    }
  }

  private async cancellationWindowMinutes(): Promise<number> {
    const settings = await this.settings.all();
    const row = settings.find((entry) => entry.key === SETTING_KEYS.cancellationWindowMinutes);
    return typeof row?.value === 'number' && Number.isInteger(row.value) ? row.value : 0;
  }

  private async paginate(
    where: Prisma.OrderWhereInput,
    query: { page: number; limit: number; status?: OrderStatus },
    /** Staff and drivers see who is carrying it; customers do not. */
    withDelivery = false,
    /** How each row is rendered. Drivers get the redacting mapper. */
    map: (row: OrderRow) => OrderDto = toOrderDto,
  ): Promise<Paginated<OrderDto>> {
    const filtered: Prisma.OrderWhereInput = {
      ...where,
      ...(query.status === undefined ? {} : { status: query.status }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where: filtered,
        include: withDelivery ? WITH_DELIVERY : WITH_ITEMS,
        orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.order.count({ where: filtered }),
    ]);

    return {
      items: rows.map(map),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }
}

/* --------------------------------- helpers -------------------------------- */

function dateRange(query: { from?: string; to?: string }): Prisma.OrderWhereInput {
  if (query.from === undefined && query.to === undefined) return {};
  return {
    placedAt: {
      ...(query.from === undefined ? {} : { gte: new Date(query.from) }),
      ...(query.to === undefined ? {} : { lte: new Date(query.to) }),
    },
  };
}

/** Keeps the refusal's reason rather than flattening everything into one code. */
function transitionException(code: string, message: string): AppException {
  if (code === 'ORDER_TERMINAL') {
    return AppException.conflict(ERROR_CODES.ORDER_ALREADY_TERMINAL, message);
  }
  if (code === 'FORBIDDEN_ACTOR') {
    return AppException.forbidden(message);
  }
  return AppException.conflict(ERROR_CODES.ILLEGAL_STATUS_TRANSITION, message);
}

/**
 * The note stored on the audit event. A cancellation's reason is the note worth
 * keeping; anything else uses whatever the employee typed.
 *
 * A reassignment is the second case, and for a different reason than the first.
 * It leaves the status where it was, so `from` and `to` on the event say nothing
 * at all about what happened - the reason the dispatcher was required to type is
 * the only thing on the row that does. It is also what carries the event past
 * the check constraint, which permits a self-transition only when it explains
 * itself.
 */
function noteFor(
  rule: TransitionRule,
  params: { note?: string | null; reason?: string | null; courierId?: string | null },
): string | null {
  if (rule.to === 'cancelled' || rule.action === 'reassign_courier') {
    return params.reason ?? params.note ?? null;
  }
  return params.note ?? null;
}
