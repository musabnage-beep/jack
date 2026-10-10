import { Injectable } from '@nestjs/common';
import {
  EARNINGS_PERIODS,
  ERROR_CODES,
  cashSettledNotification,
  earningsRanges,
  evaluateSettlement,
  isOutstandingCollection,
} from '@jack/contracts';
import type {
  BranchFinanceReportDto,
  CashSettlementDto,
  CodCollectionDto,
  CollectionQuery,
  CourierCashRowDto,
  CreateSettlementInput,
  DriverEarningsSummaryDto,
  EarningsPeriod,
  EarningsRange,
  EarningsWindowDto,
  FinanceReportQuery,
  Paginated,
  SettlementQuery,
} from '@jack/contracts';
import type { CodCollectionStatus, Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { assertBranchAccess, resolveBranchId } from '../auth/branch-scope';
import {
  COLLECTION_INCLUDE,
  SETTLEMENT_INCLUDE,
  toCashSettlementDto,
  toCodCollectionDto,
} from './finance.mapper';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

/**
 * Money after the delivery.
 *
 * Three questions live here and the whole module is arranged so that no answer
 * to one can be mistaken for an answer to another:
 *
 *  * **What has a driver earned?** A sum of `Delivery.driverEarning`, which was
 *    snapshotted at each handover. Nothing in this file recomputes pay from
 *    today's settings, so an admin editing the rate this morning cannot move a
 *    figure a driver already read last night.
 *  * **What cash is out there?** A sum over `CodCollection`, which is a record
 *    of notes that changed hands and has nothing to do with `Order.status`. A
 *    delivered order is a delivered order; its cash is a separate fact with a
 *    separate lifecycle, and `DELIVERED != CASH_SETTLED` is enforced by there
 *    being two tables rather than by a convention somebody has to remember.
 *  * **Has the branch counted it?** `settle()`, and only `settle()`.
 *
 * Every read is aggregated in SQL. That is not an optimisation: a total summed
 * on a client is a total that depends on how many pages the client fetched, and
 * a driver whose earnings screen disagrees with payroll will not trust either.
 *
 * Scoping is split by audience rather than by a flag. The driver-facing methods
 * take `RequestDriver` and filter on `driver.id`, so there is no parameter a
 * driver could send that would widen the query. The staff-facing ones take
 * `RequestUser` and go through `resolveBranchId`, which pins branch staff to
 * their own branch and makes an admin name the branch they mean.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  /* --------------------------- the driver's own money --------------------------- */

  /**
   * Today, this week and this month, plus the cash in this driver's jacket.
   *
   * One response rather than three requests, because the app shows all three
   * figures side by side and three round trips spanning a Riyadh midnight would
   * let "today" and "this week" disagree about which day it is.
   *
   * `cashInHand` is every unsettled collection this driver holds, with no date
   * bound at all. That asymmetry with the windows is the point: a driver who
   * forgot to hand in last Thursday's money still has it, and a month-bounded
   * total would quietly forgive the debt at the turn of the month.
   */
  async summaryForDriver(driver: RequestDriver, asOf?: string): Promise<DriverEarningsSummaryDto> {
    const ranges = earningsRanges(asOf === undefined ? new Date() : new Date(asOf));

    const [windows, inHand, compensation] = await Promise.all([
      Promise.all(EARNINGS_PERIODS.map((period) => this.window(driver.id, period, ranges[period]))),
      this.prisma.codCollection.aggregate({
        where: { courierId: driver.id, status: 'collected' },
        _sum: { collectedAmount: true },
        _count: { _all: true },
      }),
      // Echoed back so the app can explain the total instead of just showing
      // it. The rate is read live here because this one is a statement about
      // what the driver will earn on the *next* delivery, not about the ones
      // already in the windows above.
      this.settings.driverCompensation(),
    ]);

    return {
      windows,
      cashInHand: inHand._sum.collectedAmount ?? 0,
      unsettledCollections: inHand._count._all,
      compensation,
    };
  }

  /**
   * One window's figures.
   *
   * Both aggregates range on `Order.deliveredAt` even though one of them reads
   * the delivery leg. Ranging the leg on its own `deliveredAt` would be the
   * obvious thing and would be wrong by a few milliseconds on every order,
   * which is enough to put a delivery in one window for pay and another for
   * count.
   */
  private async window(
    courierId: string,
    period: EarningsPeriod,
    range: EarningsRange,
  ): Promise<EarningsWindowDto> {
    const window = { gte: range.from, lt: range.to };

    const [orders, legs, cash] = await Promise.all([
      this.prisma.order.aggregate({
        where: { delivery: { courierId }, status: 'delivered', deliveredAt: window },
        _count: { _all: true },
        _sum: { deliveryFee: true, total: true },
      }),
      this.prisma.delivery.aggregate({
        where: { courierId, order: { status: 'delivered', deliveredAt: window } },
        _sum: { driverEarning: true },
      }),
      // Grouped rather than summed twice, so collected and outstanding are read
      // off one snapshot. Two queries could straddle a settlement and report
      // cash as both outstanding and already counted in.
      this.prisma.codCollection.groupBy({
        by: ['status'],
        where: { courierId, collectedAt: window },
        _sum: { collectedAmount: true },
      }),
    ]);

    const totals = cashTotals(cash);

    return {
      period,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      deliveredOrders: orders._count._all,
      earnings: legs._sum.driverEarning ?? 0,
      deliveryFees: orders._sum.deliveryFee ?? 0,
      orderValue: orders._sum.total ?? 0,
      cashCollected: totals.collected,
      cashOutstanding: totals.outstanding,
    };
  }

  /** This driver's collections, newest first. Read-only: see the controller. */
  listCollectionsForDriver(
    driver: RequestDriver,
    query: CollectionQuery,
  ): Promise<Paginated<CodCollectionDto>> {
    return this.pageCollections(
      {
        courierId: driver.id,
        ...statusFilter(query.status),
        ...collectedAtFilter(query),
      },
      query,
    );
  }

  listSettlementsForDriver(
    driver: RequestDriver,
    query: SettlementQuery,
  ): Promise<Paginated<CashSettlementDto>> {
    return this.pageSettlements({ courierId: driver.id, ...settledAtFilter(query) }, query);
  }

  /* ------------------------------- branch views ------------------------------ */

  /**
   * `async` so a scope refusal arrives as a rejection rather than a synchronous
   * throw from a method whose signature promises a promise. The same applies to
   * `listSettlements` and `branchReport` below: `resolveBranchId` throws, and a
   * caller that only wrote `.catch()` would otherwise miss it.
   */
  async listCollections(
    user: RequestUser,
    query: CollectionQuery,
  ): Promise<Paginated<CodCollectionDto>> {
    return this.pageCollections(
      {
        branchId: resolveBranchId(user, query.branchId),
        ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
        ...statusFilter(query.status),
        ...collectedAtFilter(query),
      },
      query,
    );
  }

  async listSettlements(
    user: RequestUser,
    query: SettlementQuery,
  ): Promise<Paginated<CashSettlementDto>> {
    return this.pageSettlements(
      {
        branchId: resolveBranchId(user, query.branchId),
        ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
        ...settledAtFilter(query),
      },
      query,
    );
  }

  /**
   * Write off one order's cash.
   *
   * The only way out of `collected` that is not a settlement, and it exists for
   * the order that was refunded at the counter or written off after the
   * handover. Crediting a till that never saw the notes would be the
   * alternative, and it would make the day's takings a number nobody could
   * reconcile against the safe.
   *
   * Only an outstanding collection can be voided. Once the cash has been
   * counted in it is the branch's money and the question has stopped being
   * about the driver - giving it back is a refund against the order, which is
   * somebody else's transaction and leaves this record standing as the true
   * statement that the money did arrive.
   */
  async voidCollection(user: RequestUser, id: string, reason: string): Promise<CodCollectionDto> {
    const existing = await this.prisma.codCollection.findUnique({
      where: { id },
      select: { branchId: true, status: true },
    });
    if (existing === null) throw AppException.notFound('Collection');

    assertBranchAccess(user, existing.branchId);

    // Re-asserted in the `where` below as well. This read is for the error
    // message a human sees; the filter is what actually keeps two concurrent
    // requests from both believing they voided it.
    if (existing.status !== 'collected') {
      throw AppException.conflict(
        ERROR_CODES.COLLECTION_ALREADY_CLOSED,
        existing.status === 'settled'
          ? 'This cash has already been counted in. Refund the order instead; the collection stands.'
          : 'This cash has already been written off.',
      );
    }

    const moved = await this.prisma.codCollection.updateMany({
      where: { id, status: 'collected', settlementId: null },
      data: { status: 'voided', voidedAt: new Date(), voidReason: reason, voidedById: user.id },
    });

    if (moved.count !== 1) {
      throw AppException.conflict(
        ERROR_CODES.COLLECTION_ALREADY_CLOSED,
        'This cash was settled while you were writing it off. Nothing was changed.',
      );
    }

    return this.findCollection(id);
  }

  private async findCollection(id: string): Promise<CodCollectionDto> {
    const row = await this.prisma.codCollection.findUnique({
      where: { id },
      include: COLLECTION_INCLUDE,
    });
    if (row === null) throw AppException.notFound('Collection');

    return toCodCollectionDto(row);
  }

  /* -------------------------------- settlement ------------------------------- */

  /**
   * "I have counted this driver's cash."
   *
   * The request names a driver and never an amount or a list of collections.
   * The server decides what is included - every outstanding row for that driver
   * at that branch - which is what makes it impossible to phrase a settlement
   * that covers some of the cash and leaves the rest looking counted.
   *
   * Duplicate settlement is prevented three times over, and the repetition is
   * deliberate because each layer catches a different story:
   *
   *  1. `FOR UPDATE` on the outstanding rows. A second request arriving while
   *     the first is in flight blocks on the locked rows, then re-evaluates its
   *     `WHERE` against the committed version - where the rows are `settled`
   *     and no longer match. It finds nothing outstanding.
   *  2. `evaluateSettlement` refuses the empty case rather than filing a
   *     zero-value settlement. That is where the blocked second request lands,
   *     and it is the actual duplicate-settlement path: nobody sends the same
   *     settlement twice on purpose, they double-tap or retry a timeout.
   *  3. The `updateMany` re-asserts `status: 'collected', settlementId: null`
   *     and the count is checked. If a row moved between the lock and the
   *     write, the whole transaction rolls back rather than filing a total that
   *     includes money another settlement also claims.
   */
  async settle(user: RequestUser, input: CreateSettlementInput): Promise<CashSettlementDto> {
    const branchId = resolveBranchId(user, input.branchId);

    const settlementId = await this.prisma.$transaction(async (tx) => {
      // Locked by row rather than by courier. A courier-level lock would be
      // simpler and would also block the handover that writes new collections,
      // which must never wait on a cashier counting a till.
      const outstanding = await tx.$queryRaw<Array<{ id: string; collected_amount: number }>>`
        SELECT id, collected_amount
        FROM cod_collections
        WHERE courier_id = ${input.courierId}::uuid
          AND branch_id = ${branchId}::uuid
          AND status = 'collected'
          AND settlement_id IS NULL
        ORDER BY collected_at
        FOR UPDATE
      `;

      const verdict = evaluateSettlement({
        outstanding: outstanding.map((row) => ({
          id: row.id,
          collectedAmount: row.collected_amount,
        })),
      });
      if (!verdict.allowed) throw AppException.conflict(verdict.code, verdict.message);

      const settlement = await tx.cashSettlement.create({
        data: {
          branchId,
          courierId: input.courierId,
          // Summed by the server from the rows it is about to move. A total the
          // request could name would be a total the request could understate,
          // and the understatement would look exactly like a correct record.
          totalAmount: verdict.totalAmount,
          collectionCount: verdict.collectionCount,
          settledById: user.id,
          reference: input.reference ?? null,
          note: input.note ?? null,
        },
        select: { id: true },
      });

      const moved = await tx.codCollection.updateMany({
        where: {
          id: { in: outstanding.map((row) => row.id) },
          status: 'collected',
          settlementId: null,
        },
        data: { status: 'settled', settlementId: settlement.id },
      });

      if (moved.count !== verdict.collectionCount) {
        throw AppException.conflict(
          ERROR_CODES.COLLECTION_ALREADY_CLOSED,
          'Some of this cash was settled while you were counting. Nothing was recorded; please try again.',
        );
      }

      return settlement.id;
    });

    const settled = await this.findSettlement(settlementId);

    // After the commit, never inside it. A driver told their cash was taken in
    // by a transaction that then rolled back is still carrying it, and still
    // owes it - and the one record they would have of the handover says
    // otherwise.
    await this.notifyDriverOfSettlement(settled);

    return settled;
  }

  /**
   * The receipt, on the driver's phone.
   *
   * A settlement is the moment a driver stops owing money, and until this
   * existed the only trace of it was a figure that quietly dropped off their
   * home screen. That is the kind of change somebody notices a week later and
   * cannot reconstruct. The notification is the timestamped record in their own
   * pocket: this much, this many collections, tonight.
   *
   * Best effort by construction. `notify` neither throws nor waits on delivery,
   * so an employee counting a till never sees an error about a push, and the
   * figure it describes is already on the earnings screen regardless.
   *
   * An external courier has no account and hears nothing. They were handed a
   * paper receipt, which is the system they are actually in.
   */
  private async notifyDriverOfSettlement(settlement: CashSettlementDto): Promise<void> {
    const courier = await this.prisma.courier.findUnique({
      where: { id: settlement.courierId },
      select: { userId: true },
    });
    if (courier?.userId == null) return;

    await this.notifications.notify(
      courier.userId,
      cashSettledNotification({
        settlementId: settlement.id,
        amount: settlement.totalAmount,
        collectionCount: settlement.collectionCount,
      }),
    );
  }

  /**
   * One settlement, scoped.
   *
   * The branch is checked against the loaded row rather than folded into the
   * query, so an employee who has somehow got hold of another branch's
   * settlement id is told it is not theirs instead of being told it does not
   * exist. Either answer is safe; this one is also true, and a manager chasing
   * a reference read out over the phone needs to know which of the two it is.
   */
  async findSettlementForStaff(user: RequestUser, id: string): Promise<CashSettlementDto> {
    const settlement = await this.findSettlement(id);
    assertBranchAccess(user, settlement.branchId);
    return settlement;
  }

  private async findSettlement(id: string): Promise<CashSettlementDto> {
    const row = await this.prisma.cashSettlement.findUnique({
      where: { id },
      include: SETTLEMENT_INCLUDE,
    });
    if (row === null) throw AppException.notFound('Settlement');

    return toCashSettlementDto(row);
  }

  /* ---------------------------------- report --------------------------------- */

  /**
   * What a branch manager needs to close a day.
   *
   * The range defaults to the current Riyadh month rather than all of history,
   * because an unbounded report grows without limit and the figure anyone is
   * actually looking at is this month's.
   *
   * The cash and earnings totals are summed from the per-driver rows instead of
   * being aggregated a second time at branch level. Two routes to one number is
   * two numbers, and the day they disagree nobody will know which to believe.
   * The order-level figures are not summed from the rows on purpose: a pickup
   * order has no driver and belongs in `deliveredValue` all the same.
   */
  async branchReport(
    user: RequestUser,
    query: FinanceReportQuery,
  ): Promise<BranchFinanceReportDto> {
    const branchId = resolveBranchId(user, query.branchId);

    const month = earningsRanges(new Date()).month;
    const from = query.from === undefined ? month.from : new Date(query.from);
    const to = query.to === undefined ? month.to : new Date(query.to);
    const window = { gte: from, lt: to };

    const [orders, online, legs, cash, lastSettlements] = await Promise.all([
      this.prisma.order.aggregate({
        where: { branchId, status: 'delivered', deliveredAt: window },
        _count: { _all: true },
        _sum: { total: true },
      }),
      // Card, wallet and the rest were settled by the provider before a driver
      // ever touched the order. They appear in no collection row, so they are
      // reported beside the cash figures to stop anyone reading those as the
      // day's takings.
      this.prisma.order.aggregate({
        where: {
          branchId,
          status: 'delivered',
          deliveredAt: window,
          paymentMethod: { not: 'cod' },
          paymentStatus: 'paid',
        },
        _sum: { total: true },
      }),
      this.prisma.delivery.groupBy({
        by: ['courierId'],
        where: { order: { branchId, status: 'delivered', deliveredAt: window } },
        _count: { _all: true },
        _sum: { driverEarning: true },
      }),
      this.prisma.codCollection.groupBy({
        by: ['courierId', 'status'],
        where: { branchId, collectedAt: window },
        _sum: { collectedAmount: true },
        _count: { _all: true },
      }),
      // Un-ranged, because "when did this driver last hand cash in" is a
      // question about now. Bounding it by the report window would show a null
      // for a driver who settled yesterday and make it look like they never had.
      this.prisma.cashSettlement.groupBy({
        by: ['courierId'],
        where: { branchId },
        _max: { settledAt: true },
      }),
    ]);

    const couriers = await this.courierRows({ branchId, legs, cash, lastSettlements });

    return {
      branchId,
      from: from.toISOString(),
      to: to.toISOString(),
      deliveredOrders: orders._count._all,
      deliveredValue: orders._sum.total ?? 0,
      onlineRevenue: online._sum.total ?? 0,
      cashCollected: sumBy(couriers, (row) => row.cashCollected),
      cashSettled: sumBy(couriers, (row) => row.cashCollected - row.cashOutstanding),
      cashOutstanding: sumBy(couriers, (row) => row.cashOutstanding),
      driverEarnings: sumBy(couriers, (row) => row.earnings),
      couriers,
    };
  }

  /**
   * Stitches the three grouped queries into one row per driver.
   *
   * A driver appears if they delivered in the window *or* are holding cash from
   * it, which is not the same set. The second half matters more: a driver who
   * delivered nothing today but still owes yesterday's notes must not drop off
   * the list the branch is chasing.
   *
   * Legs with no courier - an external company's rider, recorded by name only -
   * are dropped rather than grouped under a blank row. There is nobody to chase
   * and no account to pay.
   */
  private async courierRows(params: {
    branchId: string;
    legs: Array<{
      courierId: string | null;
      _count: { _all: number };
      _sum: { driverEarning: number | null };
    }>;
    cash: Array<{
      courierId: string;
      status: CodCollectionStatus;
      _sum: { collectedAmount: number | null };
      _count: { _all: number };
    }>;
    lastSettlements: Array<{ courierId: string; _max: { settledAt: Date | null } }>;
  }): Promise<CourierCashRowDto[]> {
    const courierIds = new Set<string>();
    for (const leg of params.legs) if (leg.courierId !== null) courierIds.add(leg.courierId);
    for (const row of params.cash) courierIds.add(row.courierId);

    if (courierIds.size === 0) return [];

    const names = new Map(
      (
        await this.prisma.courier.findMany({
          where: { id: { in: [...courierIds] } },
          select: { id: true, name: true },
        })
      ).map((courier) => [courier.id, courier.name]),
    );

    const lastSettledAt = new Map(
      params.lastSettlements.map((row) => [row.courierId, row._max.settledAt]),
    );

    const rows = [...courierIds].map((courierId) => {
      const leg = params.legs.find((candidate) => candidate.courierId === courierId);
      const totals = cashTotals(params.cash.filter((row) => row.courierId === courierId));

      return {
        courierId,
        courierName: names.get(courierId) ?? 'Unknown',
        deliveredOrders: leg?._count._all ?? 0,
        earnings: leg?._sum.driverEarning ?? 0,
        cashCollected: totals.collected,
        cashOutstanding: totals.outstanding,
        outstandingCollections: totals.outstandingCount,
        lastSettledAt: lastSettledAt.get(courierId)?.toISOString() ?? null,
      };
    });

    // Most cash owed first. The report exists to be acted on, and the driver
    // holding the most of the branch's money is who it should be acted on.
    rows.sort((a, b) => b.cashOutstanding - a.cashOutstanding || b.earnings - a.earnings);
    return rows;
  }

  /* -------------------------------- internals ------------------------------- */

  private async pageCollections(
    where: Prisma.CodCollectionWhereInput,
    query: CollectionQuery,
  ): Promise<Paginated<CodCollectionDto>> {
    const [rows, total] = await Promise.all([
      this.prisma.codCollection.findMany({
        where,
        include: COLLECTION_INCLUDE,
        orderBy: [{ collectedAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.codCollection.count({ where }),
    ]);

    return {
      items: rows.map(toCodCollectionDto),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }

  private async pageSettlements(
    where: Prisma.CashSettlementWhereInput,
    query: SettlementQuery,
  ): Promise<Paginated<CashSettlementDto>> {
    const [rows, total] = await Promise.all([
      this.prisma.cashSettlement.findMany({
        where,
        include: SETTLEMENT_INCLUDE,
        orderBy: [{ settledAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.cashSettlement.count({ where }),
    ]);

    return {
      items: rows.map(toCashSettlementDto),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }
}

/**
 * Collected and outstanding, from one grouped-by-status result.
 *
 * `voided` is excluded from both. A written-off order's cash was never takings
 * and is no longer owed, so counting it as collected would credit a till that
 * never saw it and counting it as outstanding would have a branch chasing a
 * refund.
 */
function cashTotals(
  groups: ReadonlyArray<{
    status: CodCollectionStatus;
    _sum: { collectedAmount: number | null };
    _count?: { _all: number };
  }>,
): { collected: number; outstanding: number; outstandingCount: number } {
  let collected = 0;
  let outstanding = 0;
  let outstandingCount = 0;

  for (const group of groups) {
    if (group.status === 'voided') continue;

    const amount = group._sum.collectedAmount ?? 0;
    collected += amount;

    if (isOutstandingCollection(group.status)) {
      outstanding += amount;
      outstandingCount += group._count?._all ?? 0;
    }
  }

  return { collected, outstanding, outstandingCount };
}

function sumBy<T>(rows: readonly T[], pick: (row: T) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0);
}

function statusFilter(status?: CodCollectionStatus): { status?: CodCollectionStatus } {
  return status === undefined ? {} : { status };
}

function collectedAtFilter(query: { from?: string; to?: string }): {
  collectedAt?: { gte?: Date; lt?: Date };
} {
  if (query.from === undefined && query.to === undefined) return {};

  return {
    collectedAt: {
      ...(query.from === undefined ? {} : { gte: new Date(query.from) }),
      ...(query.to === undefined ? {} : { lt: new Date(query.to) }),
    },
  };
}

function settledAtFilter(query: { from?: string; to?: string }): {
  settledAt?: { gte?: Date; lt?: Date };
} {
  if (query.from === undefined && query.to === undefined) return {};

  return {
    settledAt: {
      ...(query.from === undefined ? {} : { gte: new Date(query.from) }),
      ...(query.to === undefined ? {} : { lt: new Date(query.to) }),
    },
  };
}
