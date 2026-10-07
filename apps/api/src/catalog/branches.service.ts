import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  TERMINAL_ORDER_STATUSES,
  distanceMeters,
  type BranchDetail,
  type BranchStatsDto,
  type BranchStatsQuery,
  type BranchStatsReport,
  type BranchSummary,
  type CreateBranchInput,
  type NearestBranchQuery,
  type UpdateBranchInput,
  type UpdateBranchSettingsInput,
} from '@jack/contracts';
import type { OrderStatus, Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { toBranchDetail, toBranchSummary } from './catalog.mapper';

/** Soft-deleted branches are invisible to every read path. */
const LIVE = { deletedAt: null } satisfies Prisma.BranchWhereInput;

type BranchTotals = Omit<BranchStatsDto, 'branchId' | 'code' | 'name' | 'isActive'>;

const TERMINAL: readonly OrderStatus[] = TERMINAL_ORDER_STATUSES;

function emptyTotals(): BranchTotals {
  return {
    orderCount: 0,
    openOrderCount: 0,
    deliveredOrderCount: 0,
    cancelledOrderCount: 0,
    revenue: 0,
    averageOrderValue: 0,
    staffCount: 0,
    lowStockCount: 0,
  };
}

/**
 * The reporting window, as a Prisma filter over `placedAt`.
 *
 * Returns null when neither bound was given, so the caller can omit the key
 * entirely rather than send `{}` and lose the index.
 */
function placedAtFilter(range: BranchStatsQuery): Prisma.DateTimeFilter | null {
  if (range.from === undefined && range.to === undefined) return null;

  return {
    ...(range.from === undefined ? {} : { gte: new Date(range.from) }),
    ...(range.to === undefined ? {} : { lte: new Date(range.to) }),
  };
}

type OrderGroup = {
  status: OrderStatus;
  _count: { _all: number };
  _sum: { total: number | null };
};

/**
 * Folds one branch's status groups into its row.
 *
 * Revenue counts `delivered` alone. An order that is still moving may yet be
 * cancelled, and a cancelled one never earned anything, so counting either would
 * report money the branch does not have.
 */
function buildBranchStats(
  branch: { id: string; code: string; nameAr: string; nameEn: string | null; isActive: boolean },
  parts: { orders: OrderGroup[]; staff: number; lowStock: number },
): BranchStatsDto {
  const countOf = (status: OrderStatus): number =>
    parts.orders.find((group) => group.status === status)?._count._all ?? 0;

  const deliveredOrderCount = countOf('delivered');
  const revenue = parts.orders
    .filter((group) => group.status === 'delivered')
    .reduce((sum, group) => sum + (group._sum.total ?? 0), 0);

  return {
    branchId: branch.id,
    code: branch.code,
    name: { ar: branch.nameAr, en: branch.nameEn },
    isActive: branch.isActive,
    orderCount: parts.orders.reduce((sum, group) => sum + group._count._all, 0),
    openOrderCount: parts.orders
      .filter((group) => !TERMINAL.includes(group.status))
      .reduce((sum, group) => sum + group._count._all, 0),
    deliveredOrderCount,
    cancelledOrderCount: countOf('cancelled'),
    revenue,
    // Integer division: the average of halalas is itself halalas, and a
    // fractional halala is not a thing that can be charged or displayed.
    averageOrderValue: deliveredOrderCount === 0 ? 0 : Math.floor(revenue / deliveredOrderCount),
    staffCount: parts.staff,
    lowStockCount: parts.lowStock,
  };
}

/**
 * The report footer.
 *
 * `averageOrderValue` is recomputed from the summed revenue and the summed
 * delivered count rather than averaged from the per-branch averages, which would
 * weight a branch with four orders the same as one with four thousand.
 */
function sumTotals(rows: BranchStatsDto[]): BranchTotals {
  const totals = rows.reduce<BranchTotals>((acc, row) => {
    acc.orderCount += row.orderCount;
    acc.openOrderCount += row.openOrderCount;
    acc.deliveredOrderCount += row.deliveredOrderCount;
    acc.cancelledOrderCount += row.cancelledOrderCount;
    acc.revenue += row.revenue;
    acc.staffCount += row.staffCount;
    acc.lowStockCount += row.lowStockCount;
    return acc;
  }, emptyTotals());

  totals.averageOrderValue =
    totals.deliveredOrderCount === 0 ? 0 : Math.floor(totals.revenue / totals.deliveredOrderCount);

  return totals;
}

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Customer-facing list: active branches only. */
  async listActive(): Promise<BranchSummary[]> {
    const branches = await this.prisma.branch.findMany({
      where: { ...LIVE, isActive: true },
      orderBy: { nameAr: 'asc' },
    });

    return branches.map(toBranchSummary);
  }

  /** Admin list: includes deactivated branches, which staff still administer. */
  async listAll(): Promise<BranchSummary[]> {
    const branches = await this.prisma.branch.findMany({
      where: LIVE,
      orderBy: { nameAr: 'asc' },
    });

    return branches.map(toBranchSummary);
  }

  async findById(id: string): Promise<BranchDetail> {
    const branch = await this.prisma.branch.findFirst({
      where: { id, ...LIVE },
      include: { hours: true },
    });

    if (branch === null) throw AppException.notFound('Branch');

    return toBranchDetail(branch);
  }

  /**
   * Picks the branch that should serve a set of coordinates.
   *
   * Returns branches sorted by distance and flags whether each one actually
   * covers the point, so the app can say "nothing delivers here" rather than
   * silently attaching the customer to a branch that cannot reach them.
   */
  async findNearest(query: NearestBranchQuery): Promise<BranchSummary[]> {
    const branches = await this.prisma.branch.findMany({
      where: { ...LIVE, isActive: true },
    });

    return branches
      .map((branch) => {
        const distance = distanceMeters(query, {
          latitude: branch.latitude,
          longitude: branch.longitude,
        });

        return {
          ...toBranchSummary(branch),
          distanceMeters: distance,
          withinCoverage: distance <= branch.deliveryRadiusMeters,
        };
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
  }

  async create(input: CreateBranchInput): Promise<BranchDetail> {
    await this.assertCodeAvailable(input.code);

    const branch = await this.prisma.branch.create({
      data: {
        code: input.code,
        nameAr: input.name.ar,
        nameEn: input.name.en ?? null,
        addressAr: input.address.ar,
        addressEn: input.address.en ?? null,
        cityAr: input.city.ar,
        cityEn: input.city.en ?? null,
        phone: input.phone,
        latitude: input.coordinates.latitude,
        longitude: input.coordinates.longitude,
        deliveryRadiusMeters: input.deliveryRadiusMeters,
        deliveryFee: input.deliveryFee,
        freeDeliveryThreshold: input.freeDeliveryThreshold,
        minimumOrderAmount: input.minimumOrderAmount,
        preparationMinutes: input.preparationMinutes,
        isActive: input.isActive,
        hours: { createMany: { data: input.hours } },
      },
      include: { hours: true },
    });

    return toBranchDetail(branch);
  }

  async update(id: string, input: UpdateBranchInput): Promise<BranchDetail> {
    await this.assertExists(id);

    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        ...(input.name === undefined
          ? {}
          : { nameAr: input.name.ar, nameEn: input.name.en ?? null }),
        ...(input.address === undefined
          ? {}
          : { addressAr: input.address.ar, addressEn: input.address.en ?? null }),
        ...(input.city === undefined
          ? {}
          : { cityAr: input.city.ar, cityEn: input.city.en ?? null }),
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.coordinates === undefined
          ? {}
          : {
              latitude: input.coordinates.latitude,
              longitude: input.coordinates.longitude,
            }),
        ...(input.deliveryRadiusMeters === undefined
          ? {}
          : { deliveryRadiusMeters: input.deliveryRadiusMeters }),
        ...(input.deliveryFee === undefined ? {} : { deliveryFee: input.deliveryFee }),
        ...(input.freeDeliveryThreshold === undefined
          ? {}
          : { freeDeliveryThreshold: input.freeDeliveryThreshold }),
        ...(input.minimumOrderAmount === undefined
          ? {}
          : { minimumOrderAmount: input.minimumOrderAmount }),
        ...(input.preparationMinutes === undefined
          ? {}
          : { preparationMinutes: input.preparationMinutes }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
        // Hours are replaced as a set: a partial week would leave the branch
        // with contradictory opening times.
        ...(input.hours === undefined
          ? {}
          : { hours: { deleteMany: {}, createMany: { data: input.hours } } }),
      },
      include: { hours: true },
    });

    return toBranchDetail(branch);
  }

  /**
   * The operational subset, for a branch's own manager.
   *
   * Deliberately a separate method rather than `update` with a narrower body.
   * `updateBranchSettingsSchema` cannot express `isActive` or `coordinates`, so
   * there is no field a caller could add to this request that would reach them -
   * the restriction is in the type, not in a runtime check somebody could forget
   * to keep in step with the schema.
   */
  async updateSettings(id: string, input: UpdateBranchSettingsInput): Promise<BranchDetail> {
    await this.assertExists(id);

    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.deliveryRadiusMeters === undefined
          ? {}
          : { deliveryRadiusMeters: input.deliveryRadiusMeters }),
        ...(input.deliveryFee === undefined ? {} : { deliveryFee: input.deliveryFee }),
        ...(input.freeDeliveryThreshold === undefined
          ? {}
          : { freeDeliveryThreshold: input.freeDeliveryThreshold }),
        ...(input.minimumOrderAmount === undefined
          ? {}
          : { minimumOrderAmount: input.minimumOrderAmount }),
        ...(input.preparationMinutes === undefined
          ? {}
          : { preparationMinutes: input.preparationMinutes }),
        // Replaced as a set, exactly as in `update`: a partial week would leave
        // the branch with contradictory opening times.
        ...(input.hours === undefined
          ? {}
          : { hours: { deleteMany: {}, createMany: { data: input.hours } } }),
      },
      include: { hours: true },
    });

    return toBranchDetail(branch);
  }

  /**
   * Branch statistics, aggregated in the database.
   *
   * `branchId` has already been decided by `resolveReportBranchId` before it
   * reaches here: null means "every branch" and is only ever produced for an
   * admin. This method does not consult the caller and must not - it is given a
   * scope, it does not choose one.
   *
   * Nothing here reads a row it does not aggregate. The order counts, the
   * revenue, the staff head-count and the low-stock count are three grouped
   * queries over indexed columns, and what crosses the wire is one small object
   * per branch. A deactivated branch is still reported: its history did not stop
   * being true when it stopped trading, and that history has to survive
   * deactivation.
   */
  async stats(branchId: string | null, range: BranchStatsQuery): Promise<BranchStatsReport> {
    const branches = await this.prisma.branch.findMany({
      where: { ...LIVE, ...(branchId === null ? {} : { id: branchId }) },
      select: { id: true, code: true, nameAr: true, nameEn: true, isActive: true },
      orderBy: { nameAr: 'asc' },
    });

    if (branches.length === 0) {
      // A named branch that does not exist is a 404; an admin asking about every
      // branch when there are none is an empty report, not an error.
      if (branchId !== null) throw AppException.notFound('Branch');
      return { branches: [], totals: emptyTotals() };
    }

    const ids = branches.map((branch) => branch.id);
    const placedAt = placedAtFilter(range);

    const [orderGroups, staffGroups, lowStockRows] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['branchId', 'status'],
        where: { branchId: { in: ids }, ...(placedAt === null ? {} : { placedAt }) },
        _count: { _all: true },
        _sum: { total: true },
      }),
      this.prisma.user.groupBy({
        by: ['branchId'],
        where: { branchId: { in: ids }, deletedAt: null, status: { not: 'deleted' } },
        _count: { _all: true },
      }),
      // Compares two columns of the same row, which Prisma's filter language
      // cannot express, so this is the one raw query here. `ids` is
      // parameterised and cast, never interpolated.
      this.prisma.$queryRaw<Array<{ branch_id: string; count: bigint }>>`
        SELECT "branch_id", COUNT(*)::bigint AS "count"
        FROM "branch_products"
        WHERE "branch_id" = ANY(${ids}::uuid[])
          AND "stock_quantity" <= "low_stock_threshold"
        GROUP BY "branch_id"
      `,
    ]);

    const rows = branches.map((branch) =>
      buildBranchStats(branch, {
        orders: orderGroups.filter((group) => group.branchId === branch.id),
        staff: staffGroups.find((group) => group.branchId === branch.id)?._count._all ?? 0,
        lowStock: Number(lowStockRows.find((row) => row.branch_id === branch.id)?.count ?? 0n),
      }),
    );

    return { branches: rows, totals: sumTotals(rows) };
  }

  /**
   * Soft delete. Orders, inventory movements and employee records all point at
   * this row, so it is retired rather than removed.
   */
  async softDelete(id: string): Promise<void> {
    await this.assertExists(id);

    const openOrders = await this.prisma.order.count({
      where: { branchId: id, status: { notIn: [...TERMINAL_ORDER_STATUSES] } },
    });

    if (openOrders > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONCURRENT_MODIFICATION,
        `This branch still has ${openOrders} order(s) in progress.`,
      );
    }

    await this.prisma.branch.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  private async assertExists(id: string): Promise<void> {
    const count = await this.prisma.branch.count({ where: { id, ...LIVE } });
    if (count === 0) throw AppException.notFound('Branch');
  }

  private async assertCodeAvailable(code: string): Promise<void> {
    const existing = await this.prisma.branch.findUnique({ where: { code } });
    if (existing !== null) {
      throw AppException.conflict(
        ERROR_CODES.VALIDATION_FAILED,
        `Branch code "${code}" is already in use.`,
      );
    }
  }
}
