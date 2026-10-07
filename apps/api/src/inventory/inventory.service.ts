import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type AdjustStockInput,
  type InventoryMovementReason,
  type InventoryMovementRecord,
  type InventoryQuery,
  type LowStockItem,
  type LowStockQuery,
  type Paginated,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { toInventoryMovementRecord } from '../catalog/catalog.mapper';

/** The subset of the locked row this service needs. */
type LockedRow = { id: string; stock_quantity: number };

/** Raw SQL returns database column names, not Prisma's camelCase fields. */
type LowStockRow = {
  branch_id: string;
  product_id: string;
  stock_quantity: number;
  low_stock_threshold: number;
  is_available: boolean;
  sku: string;
  name_ar: string;
  name_en: string | null;
};

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Applies a stock change and records it in the ledger, atomically.
   *
   * The branch_products row is locked with SELECT ... FOR UPDATE before it is
   * read, so two concurrent adjustments queue rather than interleave. Without
   * the lock, both would read the same "before" value and one write would be
   * lost. The ledger row and the new quantity are written in the same
   * transaction, so the ledger can never disagree with the balance.
   */
  async adjust(input: AdjustStockInput, actorId: string): Promise<InventoryMovementRecord> {
    const movementId = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedRow[]>`
        SELECT id, stock_quantity
        FROM branch_products
        WHERE branch_id = ${input.branchId}::uuid
          AND product_id = ${input.productId}::uuid
        FOR UPDATE
      `;

      const row = rows[0];
      if (row === undefined) {
        throw new AppException(
          ERROR_CODES.PRODUCT_NOT_IN_BRANCH,
          404,
          'This branch does not carry that product',
        );
      }

      const before = row.stock_quantity;
      // A stock take states the counted total; everything else states a change.
      const delta =
        input.absoluteQuantity === undefined ? (input.delta ?? 0) : input.absoluteQuantity - before;

      if (delta === 0) {
        throw AppException.badRequest(
          ERROR_CODES.VALIDATION_FAILED,
          'That adjustment would not change the stock level.',
        );
      }

      const after = before + delta;

      // Belt and braces: the database also carries a CHECK constraint. This
      // check exists to return a useful error instead of a constraint violation.
      if (after < 0) {
        throw new AppException(
          ERROR_CODES.NEGATIVE_STOCK_REJECTED,
          409,
          `Only ${before} in stock; that change would leave ${after}.`,
          { details: { delta: [`Cannot remove more than the ${before} currently in stock.`] } },
        );
      }

      return this.applyLockedDelta(tx, {
        branchProductId: row.id,
        branchId: input.branchId,
        productId: input.productId,
        before,
        delta,
        reason: input.reason,
        note: input.note ?? null,
        actorId,
      });
    });

    const saved = await this.prisma.inventoryMovement.findUniqueOrThrow({
      where: { id: movementId },
      include: { product: { select: { nameAr: true, nameEn: true } } },
    });

    return toInventoryMovementRecord(saved);
  }

  /**
   * Writes a new balance and its ledger row together, returning the movement id.
   *
   * The caller must already hold a lock on the branch_products row; this does not
   * take one, because checkout locks every line it needs up front and in a fixed
   * order. Both callers go through here so the ledger and the balance can never
   * be updated in one place and forgotten in the other.
   */
  async applyLockedDelta(
    tx: Prisma.TransactionClient,
    input: {
      branchProductId: string;
      branchId: string;
      productId: string;
      before: number;
      delta: number;
      reason: InventoryMovementReason;
      note?: string | null;
      actorId: string | null;
      orderId?: string | null;
    },
  ): Promise<string> {
    const after = input.before + input.delta;

    await tx.branchProduct.update({
      where: { id: input.branchProductId },
      data: { stockQuantity: after },
    });

    const movement = await tx.inventoryMovement.create({
      data: {
        branchId: input.branchId,
        productId: input.productId,
        delta: input.delta,
        quantityBefore: input.before,
        quantityAfter: after,
        reason: input.reason,
        note: input.note ?? null,
        actorId: input.actorId,
        orderId: input.orderId ?? null,
      },
      select: { id: true },
    });

    return movement.id;
  }

  /** The audit trail. Append-only, so this is a pure read. */
  async listMovements(query: InventoryQuery): Promise<Paginated<InventoryMovementRecord>> {
    const where: Prisma.InventoryMovementWhereInput = {
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.productId === undefined ? {} : { productId: query.productId }),
      ...(query.reason === undefined ? {} : { reason: query.reason }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.inventoryMovement.findMany({
        where,
        include: { product: { select: { nameAr: true, nameEn: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.inventoryMovement.count({ where }),
    ]);

    return {
      items: rows.map(toInventoryMovementRecord),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }

  /**
   * Products at or below their reorder point, scarcest first, so the branch
   * sees what to restock before it sells out.
   */
  async lowStock(query: LowStockQuery & { branchId: string }): Promise<Paginated<LowStockItem>> {
    // Raw SQL because the predicate compares two columns, which Prisma's where
    // clause cannot express. Filtering in JS after paging would make `total`
    // wrong and return short pages.
    const offset = (query.page - 1) * query.limit;

    const rows = await this.prisma.$queryRaw<LowStockRow[]>`
      SELECT bp.branch_id, bp.product_id, bp.stock_quantity, bp.low_stock_threshold,
             bp.is_available, p.sku, p.name_ar, p.name_en
      FROM branch_products bp
      JOIN products p ON p.id = bp.product_id
      WHERE bp.branch_id = ${query.branchId}::uuid
        AND p.deleted_at IS NULL
        AND p.is_active = true
        AND bp.stock_quantity <= bp.low_stock_threshold
      ORDER BY bp.stock_quantity ASC, bp.product_id ASC
      LIMIT ${query.limit} OFFSET ${offset}
    `;

    const counted = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS count
      FROM branch_products bp
      JOIN products p ON p.id = bp.product_id
      WHERE bp.branch_id = ${query.branchId}::uuid
        AND p.deleted_at IS NULL
        AND p.is_active = true
        AND bp.stock_quantity <= bp.low_stock_threshold
    `;

    const total = Number(counted[0]?.count ?? 0);

    return {
      items: rows.map((row) => ({
        branchId: row.branch_id,
        productId: row.product_id,
        sku: row.sku,
        name: row.name_en === null ? { ar: row.name_ar } : { ar: row.name_ar, en: row.name_en },
        stockQuantity: row.stock_quantity,
        lowStockThreshold: row.low_stock_threshold,
        isAvailable: row.is_available,
      })),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }
}
