import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@jack/contracts';
import type { CollectionQuery, SettlementQuery } from '@jack/contracts';

import { AppException } from '../../common/errors/app.exception';
import { FinanceService } from '../finance.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestDriver, RequestUser } from '../../auth/auth.types';
import type { SettingsService } from '../../settings/settings.service';

const BRANCH = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH = '22222222-2222-4222-8222-222222222222';
const COURIER = '33333333-3333-4333-8333-333333333333';

const driver = { id: COURIER, branchId: BRANCH } as RequestDriver;
const employee = { id: 'user-emp', role: 'employee', branchId: BRANCH } as RequestUser;
const admin = { id: 'user-admin', role: 'admin', branchId: null } as RequestUser;

const compensation = { perDeliveryFee: 500, deliveryFeeShareBasisPoints: 5000 };

const page: CollectionQuery = { page: 1, limit: 20 };
const settlementPage: SettlementQuery = { page: 1, limit: 20 };

/**
 * A Prisma double that answers every aggregate with zeroes unless a test says
 * otherwise.
 *
 * Deliberately not a stub per test. Most of what this service does is run five
 * or six aggregates and add the results up, so a harness that returns empty
 * sums by default lets each test name only the figures it is actually about -
 * and a test that forgets one gets a zero rather than an undefined.
 */
function build(overrides: Record<string, unknown> = {}) {
  const emptyAggregate = { _count: { _all: 0 }, _sum: {} };

  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    cashSettlement: { create: vi.fn().mockResolvedValue({ id: 'settlement-1' }) },
    codCollection: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };

  const prisma = {
    order: { aggregate: vi.fn().mockResolvedValue(emptyAggregate) },
    delivery: {
      aggregate: vi.fn().mockResolvedValue(emptyAggregate),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    codCollection: {
      aggregate: vi.fn().mockResolvedValue(emptyAggregate),
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    cashSettlement: {
      findUnique: vi.fn().mockResolvedValue(settlementRow()),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    courier: {
      findMany: vi.fn().mockResolvedValue([{ id: COURIER, name: 'Sami' }]),
      findUnique: vi.fn().mockResolvedValue({ userId: 'user-driver' }),
    },
    $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    ...overrides,
  };

  const settings = { driverCompensation: vi.fn().mockResolvedValue(compensation) };
  const notifications = { notify: vi.fn().mockResolvedValue(true) };

  const service = new FinanceService(
    prisma as unknown as PrismaService,
    settings as unknown as SettingsService,
    notifications as unknown as NotificationsService,
  );

  return { service, prisma, settings, notifications, tx };
}

function settlementRow() {
  return {
    id: 'settlement-1',
    branchId: BRANCH,
    courierId: COURIER,
    totalAmount: 14_825,
    collectionCount: 3,
    settledAt: new Date('2026-03-10T18:00:00.000Z'),
    settledById: 'user-emp',
    reference: 'till-2',
    note: null,
    createdAt: new Date('2026-03-10T18:00:00.000Z'),
    courier: { name: 'Sami' },
    settledBy: { fullName: 'Nora' },
  };
}

async function refusalOf(promise: Promise<unknown>): Promise<AppException> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    return error as AppException;
  }
  throw new Error('expected a refusal, got a success');
}

/* --------------------------- the driver's own money -------------------------- */

describe("a driver's earnings summary", () => {
  it('answers all three windows in one response', async () => {
    const { service } = build();

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.windows.map((w) => w.period)).toEqual(['today', 'week', 'month']);
  });

  it('sums pay from the snapshot on the leg, not from today\u2019s rate', async () => {
    // `driverEarning` was computed and stored at each handover. If this summed
    // `deliveryFee * share` instead, every driver's past week would move the
    // next time an admin touched the compensation setting.
    const { service, prisma } = build();
    prisma.delivery.aggregate.mockResolvedValue({ _sum: { driverEarning: 4200 } });

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.windows[0]?.earnings).toBe(4200);
    expect(prisma.delivery.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ _sum: { driverEarning: true } }),
    );
  });

  it('reports cash in hand with no date bound at all', async () => {
    // The asymmetry with the windows is the point. A driver who forgot to settle
    // last Thursday still has that money, and a month-bounded total would
    // forgive the debt at the turn of the month.
    const { service, prisma } = build();
    prisma.codCollection.aggregate.mockResolvedValue({
      _sum: { collectedAmount: 23_000 },
      _count: { _all: 4 },
    });

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.cashInHand).toBe(23_000);
    expect(summary.unsettledCollections).toBe(4);
    expect(prisma.codCollection.aggregate).toHaveBeenCalledWith({
      where: { courierId: COURIER, status: 'collected' },
      _sum: { collectedAmount: true },
      _count: { _all: true },
    });
  });

  it('echoes the configured rate so the app can explain the total', async () => {
    const { service } = build();

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.compensation).toEqual(compensation);
  });

  it('keeps settled cash in `collected` and out of `outstanding`', async () => {
    // Collected is a historical fact about a window; outstanding is a claim
    // about now. Settling cash must move one and not the other, or a branch
    // closing its books would watch the day's takings shrink.
    const { service, prisma } = build();
    prisma.codCollection.groupBy.mockResolvedValue([
      { status: 'collected', _sum: { collectedAmount: 5000 } },
      { status: 'settled', _sum: { collectedAmount: 9000 } },
      { status: 'voided', _sum: { collectedAmount: 7000 } },
    ]);

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.windows[0]?.cashCollected).toBe(14_000);
    expect(summary.windows[0]?.cashOutstanding).toBe(5000);
  });

  it('counts a delivered order with no cash at all', async () => {
    // A card order produced an earning and no collection. Nothing here may
    // infer one from the other: delivered is not paid, and paid is not settled.
    const { service, prisma } = build();
    prisma.order.aggregate.mockResolvedValue({
      _count: { _all: 2 },
      _sum: { deliveryFee: 3000, total: 40_000 },
    });

    const summary = await service.summaryForDriver(driver, '2026-03-10T12:00:00.000Z');

    expect(summary.windows[0]?.deliveredOrders).toBe(2);
    expect(summary.windows[0]?.deliveryFees).toBe(3000);
    expect(summary.windows[0]?.cashCollected).toBe(0);
  });
});

describe('what a driver is allowed to ask for', () => {
  it('scopes collections to the session\u2019s courier record', async () => {
    const { service, prisma } = build();

    await service.listCollectionsForDriver(driver, page);

    expect(prisma.codCollection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { courierId: COURIER } }),
    );
  });

  it('ignores a courierId or branchId a driver puts in the query', async () => {
    // The schema accepts both because branch staff send them. On this path they
    // are dropped rather than refused: there is no question a driver can phrase
    // here other than "mine", which is stronger than validating the answer.
    const { service, prisma } = build();

    await service.listCollectionsForDriver(driver, {
      ...page,
      courierId: '44444444-4444-4444-8444-444444444444',
      branchId: OTHER_BRANCH,
    });

    expect(prisma.codCollection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { courierId: COURIER } }),
    );
  });

  it('scopes settlements the same way, so receipts are a driver\u2019s own', async () => {
    const { service, prisma } = build();

    await service.listSettlementsForDriver(driver, {
      ...settlementPage,
      courierId: '44444444-4444-4444-8444-444444444444',
    });

    expect(prisma.cashSettlement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { courierId: COURIER } }),
    );
  });
});

/* -------------------------------- branch views ------------------------------- */

describe('branch isolation on the money', () => {
  it('pins an employee to their own branch however they ask', async () => {
    const { service, prisma } = build();

    await service.listCollections(employee, page);

    expect(prisma.codCollection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { branchId: BRANCH } }),
    );
  });

  it('refuses an employee who names another branch', async () => {
    const { service } = build();

    const refusal = await refusalOf(
      service.listCollections(employee, { ...page, branchId: OTHER_BRANCH }),
    );

    expect(refusal.code).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
    expect(refusal.getStatus()).toBe(403);
  });

  it('makes an admin name the branch they mean', async () => {
    // An admin has no branch of their own, so an omitted branch is a question
    // with no answer rather than a licence to read every branch's till.
    const { service } = build();

    const refusal = await refusalOf(service.branchReport(admin, {}));

    expect(refusal.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('will not hand an employee another branch\u2019s settlement by id', async () => {
    const { service, prisma } = build();
    prisma.cashSettlement.findUnique.mockResolvedValue({
      ...settlementRow(),
      branchId: OTHER_BRANCH,
    });

    const refusal = await refusalOf(service.findSettlementForStaff(employee, 'settlement-1'));

    expect(refusal.code).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
  });
});

/* ---------------------------------- voiding ---------------------------------- */

describe('writing cash off', () => {
  function collectionRow(status = 'collected') {
    return {
      id: 'c1',
      orderId: 'order-1',
      branchId: BRANCH,
      courierId: COURIER,
      status,
      expectedAmount: 5000,
      collectedAmount: 5000,
      collectedAt: new Date('2026-03-10T15:00:00.000Z'),
      settlementId: null,
      voidedAt: null,
      voidReason: null,
      voidedById: null,
      createdAt: new Date('2026-03-10T15:00:00.000Z'),
      updatedAt: new Date('2026-03-10T15:00:00.000Z'),
      order: { orderNumber: 'JM-2026-000123', paymentStatus: 'pending', paymentMethod: 'cod' },
      courier: { name: 'Sami' },
      settlement: null,
    };
  }

  it('records who wrote it off and why', async () => {
    const { service, prisma } = build();
    prisma.codCollection.findUnique
      .mockResolvedValueOnce({ branchId: BRANCH, status: 'collected' })
      .mockResolvedValueOnce({
        ...collectionRow('voided'),
        voidedAt: new Date('2026-03-11T09:00:00.000Z'),
        voidReason: 'refunded at the counter',
      });
    prisma.codCollection.updateMany.mockResolvedValue({ count: 1 });

    const voided = await service.voidCollection(employee, 'c1', 'refunded at the counter');

    expect(prisma.codCollection.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', status: 'collected', settlementId: null },
      data: expect.objectContaining({
        status: 'voided',
        voidReason: 'refunded at the counter',
        voidedById: 'user-emp',
      }),
    });
    expect(voided.voidReason).toBe('refunded at the counter');
  });

  it('will not write off cash the branch has already counted in', async () => {
    // Once the notes are in the till they are the branch's money and the
    // question has stopped being about the driver. Giving them back is a refund
    // against the order; this record stays true, because the money did arrive.
    const { service, prisma } = build();
    prisma.codCollection.findUnique.mockResolvedValue({ branchId: BRANCH, status: 'settled' });

    const refusal = await refusalOf(service.voidCollection(employee, 'c1', 'customer complained'));

    expect(refusal.code).toBe(ERROR_CODES.COLLECTION_ALREADY_CLOSED);
    expect(refusal.message).toContain('Refund the order instead');
    expect(prisma.codCollection.updateMany).not.toHaveBeenCalled();
  });

  it('refuses the second write-off instead of overwriting the first reason', async () => {
    const { service, prisma } = build();
    prisma.codCollection.findUnique.mockResolvedValue({ branchId: BRANCH, status: 'voided' });

    const refusal = await refusalOf(service.voidCollection(employee, 'c1', 'again'));

    expect(refusal.code).toBe(ERROR_CODES.COLLECTION_ALREADY_CLOSED);
  });

  it('loses the race rather than voiding cash that was just settled', async () => {
    const { service, prisma } = build();
    prisma.codCollection.findUnique.mockResolvedValue({ branchId: BRANCH, status: 'collected' });
    prisma.codCollection.updateMany.mockResolvedValue({ count: 0 });

    const refusal = await refusalOf(service.voidCollection(employee, 'c1', 'written off'));

    expect(refusal.code).toBe(ERROR_CODES.COLLECTION_ALREADY_CLOSED);
  });

  it('will not reach into another branch\u2019s cash', async () => {
    const { service, prisma } = build();
    prisma.codCollection.findUnique.mockResolvedValue({
      branchId: OTHER_BRANCH,
      status: 'collected',
    });

    const refusal = await refusalOf(service.voidCollection(employee, 'c1', 'written off'));

    expect(refusal.code).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
    expect(prisma.codCollection.updateMany).not.toHaveBeenCalled();
  });
});

/* --------------------------------- settlement -------------------------------- */

describe('counting a driver\u2019s cash in', () => {
  function outstanding() {
    return [
      { id: 'c1', collected_amount: 4500 },
      { id: 'c2', collected_amount: 10_000 },
      { id: 'c3', collected_amount: 325 },
    ];
  }

  it('sums the total itself, so a request cannot understate it', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue(outstanding());
    tx.codCollection.updateMany.mockResolvedValue({ count: 3 });

    await service.settle(employee, { courierId: COURIER, reference: 'till-2' });

    expect(tx.cashSettlement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ totalAmount: 14_825, collectionCount: 3 }),
      }),
    );
  });

  it('moves exactly the rows it locked, and only while they are still open', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue(outstanding());
    tx.codCollection.updateMany.mockResolvedValue({ count: 3 });

    await service.settle(employee, { courierId: COURIER });

    expect(tx.codCollection.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['c1', 'c2', 'c3'] }, status: 'collected', settlementId: null },
      data: { status: 'settled', settlementId: 'settlement-1' },
    });
  });

  it('records who counted it', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue(outstanding());
    tx.codCollection.updateMany.mockResolvedValue({ count: 3 });

    const settlement = await service.settle(employee, { courierId: COURIER });

    expect(tx.cashSettlement.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ settledById: 'user-emp' }) }),
    );
    expect(settlement.settledByName).toBe('Nora');
  });

  it('refuses the duplicate rather than filing a second record of one count', async () => {
    // The real shape of a duplicate: the first request settled the cash and the
    // double tap behind it finds nothing outstanding. An empty settlement would
    // leave a branch manager unable to say which of two records was real.
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);

    const refusal = await refusalOf(service.settle(employee, { courierId: COURIER }));

    expect(refusal.code).toBe(ERROR_CODES.NOTHING_TO_SETTLE);
    expect(refusal.getStatus()).toBe(409);
    expect(tx.cashSettlement.create).not.toHaveBeenCalled();
  });

  it('rolls the whole thing back if a row moved while it was counting', async () => {
    // The lock should make this impossible. It is checked anyway because the
    // failure it guards against - a total that includes money another
    // settlement also claims - is unrecoverable once written.
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue(outstanding());
    tx.codCollection.updateMany.mockResolvedValue({ count: 2 });

    const refusal = await refusalOf(service.settle(employee, { courierId: COURIER }));

    expect(refusal.code).toBe(ERROR_CODES.COLLECTION_ALREADY_CLOSED);
  });

  it('refuses to settle a driver at another branch', async () => {
    const { service, tx } = build();

    const refusal = await refusalOf(
      service.settle(employee, { courierId: COURIER, branchId: OTHER_BRANCH }),
    );

    expect(refusal.code).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

/* ---------------------------------- report ----------------------------------- */

describe('the branch cash report', () => {
  function reportHarness() {
    const harness = build();

    harness.prisma.order.aggregate
      .mockResolvedValueOnce({ _count: { _all: 9 }, _sum: { total: 120_000 } })
      .mockResolvedValueOnce({ _count: { _all: 4 }, _sum: { total: 70_000 } });

    harness.prisma.delivery.groupBy.mockResolvedValue([
      { courierId: COURIER, _count: { _all: 5 }, _sum: { driverEarning: 6000 } },
      // An external company's rider, recorded by name only. There is nobody to
      // chase and no account to pay, so this must not become a blank row.
      { courierId: null, _count: { _all: 2 }, _sum: { driverEarning: null } },
    ]);

    harness.prisma.codCollection.groupBy.mockResolvedValue([
      {
        courierId: COURIER,
        status: 'collected',
        _sum: { collectedAmount: 20_000 },
        _count: { _all: 3 },
      },
      {
        courierId: COURIER,
        status: 'settled',
        _sum: { collectedAmount: 30_000 },
        _count: { _all: 5 },
      },
      {
        courierId: COURIER,
        status: 'voided',
        _sum: { collectedAmount: 8000 },
        _count: { _all: 1 },
      },
    ]);

    harness.prisma.cashSettlement.groupBy.mockResolvedValue([
      { courierId: COURIER, _max: { settledAt: new Date('2026-03-09T18:00:00.000Z') } },
    ]);

    return harness;
  }

  it('reports cash owed per driver, because that is who it is owed by', async () => {
    const { service } = reportHarness();

    const report = await service.branchReport(employee, {});

    expect(report.couriers).toEqual([
      {
        courierId: COURIER,
        courierName: 'Sami',
        deliveredOrders: 5,
        earnings: 6000,
        cashCollected: 50_000,
        cashOutstanding: 20_000,
        outstandingCollections: 3,
        lastSettledAt: '2026-03-09T18:00:00.000Z',
      },
    ]);
  });

  it('sums the branch totals from those rows rather than counting twice', async () => {
    // Two routes to one number is two numbers, and the day they disagree
    // nobody will know which to believe.
    const { service } = reportHarness();

    const report = await service.branchReport(employee, {});

    expect(report.cashCollected).toBe(50_000);
    expect(report.cashOutstanding).toBe(20_000);
    expect(report.cashSettled).toBe(30_000);
    expect(report.driverEarnings).toBe(6000);
  });

  it('keeps card takings out of the cash figures entirely', async () => {
    // Online orders were settled by the provider before a driver touched them
    // and appear in no collection row. They are reported beside the cash so
    // nobody reads the cash as the day's takings.
    const { service } = reportHarness();

    const report = await service.branchReport(employee, {});

    expect(report.deliveredValue).toBe(120_000);
    expect(report.onlineRevenue).toBe(70_000);
  });

  it('drops a leg with no courier instead of grouping it under a blank row', async () => {
    const { service } = reportHarness();

    const report = await service.branchReport(employee, {});

    expect(report.couriers).toHaveLength(1);
    expect(report.deliveredOrders).toBe(9);
  });

  it('keeps a driver who delivered nothing but still owes yesterday\u2019s notes', async () => {
    const { service, prisma } = build();
    prisma.delivery.groupBy.mockResolvedValue([]);
    prisma.codCollection.groupBy.mockResolvedValue([
      {
        courierId: COURIER,
        status: 'collected',
        _sum: { collectedAmount: 6000 },
        _count: { _all: 1 },
      },
    ]);

    const report = await service.branchReport(employee, {});

    expect(report.couriers).toHaveLength(1);
    expect(report.couriers[0]?.deliveredOrders).toBe(0);
    expect(report.couriers[0]?.cashOutstanding).toBe(6000);
  });

  it('defaults to the current Riyadh month rather than all of history', async () => {
    const { service, prisma } = build();

    const report = await service.branchReport(employee, {});

    expect(new Date(report.to).getTime()).toBeGreaterThan(new Date(report.from).getTime());
    expect(prisma.order.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          branchId: BRANCH,
          status: 'delivered',
          deliveredAt: { gte: new Date(report.from), lt: new Date(report.to) },
        }),
      }),
    );
  });
});
