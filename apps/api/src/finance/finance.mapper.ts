import { collectionVariance } from '@jack/contracts';
import type { CashSettlementDto, CodCollectionDto } from '@jack/contracts';
import type { CashSettlement, CodCollection, PaymentMethod, PaymentStatus } from '@prisma/client';

/**
 * Rows to DTOs, for money.
 *
 * Both mappers name the joined fields they need in a hand-written type rather
 * than borrowing Prisma's generated payload. Widening an `include` then costs a
 * deliberate edit here, which is what stops a settlement response from one day
 * carrying a customer's phone number because somebody needed it two joins away.
 */

/** Every read of a collection. Keeps the joins in one place. */
export const COLLECTION_INCLUDE = {
  order: { select: { orderNumber: true, paymentStatus: true, paymentMethod: true } },
  courier: { select: { name: true } },
  settlement: { select: { settledAt: true } },
} as const;

export type CollectionRow = CodCollection & {
  order: { orderNumber: string; paymentStatus: PaymentStatus; paymentMethod: PaymentMethod };
  courier: { name: string };
  settlement: { settledAt: Date } | null;
};

/**
 * `variance` is computed here rather than stored.
 *
 * It is a difference between two columns that are both already on the row, so a
 * third column holding their subtraction would be a number that could disagree
 * with its own inputs after a correction.
 */
export function toCodCollectionDto(row: CollectionRow): CodCollectionDto {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    branchId: row.branchId,
    courierId: row.courierId,
    courierName: row.courier.name,
    status: row.status,
    expectedAmount: row.expectedAmount,
    collectedAmount: row.collectedAmount,
    variance: collectionVariance({
      expectedAmount: row.expectedAmount,
      collectedAmount: row.collectedAmount,
    }),
    collectedAt: row.collectedAt.toISOString(),
    settlementId: row.settlementId,
    settledAt: row.settlement?.settledAt.toISOString() ?? null,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
    paymentStatus: row.order.paymentStatus,
    paymentMethod: row.order.paymentMethod,
  };
}

export const SETTLEMENT_INCLUDE = {
  courier: { select: { name: true } },
  settledBy: { select: { fullName: true } },
} as const;

export type SettlementRow = CashSettlement & {
  courier: { name: string };
  settledBy: { fullName: string } | null;
};

/**
 * `settledByName` goes out alongside `settledById` because the id is for the
 * audit trail and the name is for the branch manager reading the list. A
 * deleted staff account nulls the id - `ON DELETE SET NULL` - and the
 * settlement survives it, because the count happened whether or not the person
 * who counted still works here.
 */
export function toCashSettlementDto(row: SettlementRow): CashSettlementDto {
  return {
    id: row.id,
    branchId: row.branchId,
    courierId: row.courierId,
    courierName: row.courier.name,
    totalAmount: row.totalAmount,
    collectionCount: row.collectionCount,
    settledAt: row.settledAt.toISOString(),
    settledById: row.settledById,
    settledByName: row.settledBy?.fullName ?? null,
    reference: row.reference,
    note: row.note,
  };
}
