import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  hasPriceDrifted,
  initialPaymentStatus,
  type CartLine,
  type CheckoutInput,
  type ErrorCode,
  type OrderDto,
  type QuoteDto,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { PricingService } from '../cart/pricing.service';
import { toAddressSnapshot, toOrderDto, toOrderItemData } from './orders.mapper';

/**
 * Postgres gives interactive transactions five seconds by default. Under the
 * concurrency this endpoint is built for, fifty checkouts queue on the same
 * shelf row, and the last of them would time out purely for waiting its turn.
 */
const TRANSACTION_OPTIONS = { timeout: 20_000, maxWait: 20_000 } as const;

/** The locked shelf row, with the columns checkout re-verifies against. */
type LockedShelf = {
  id: string;
  product_id: string;
  stock_quantity: number;
  price: number | null;
  is_available: boolean;
  base_price: number;
  product_is_active: boolean;
  product_deleted_at: Date | null;
};

@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly inventory: InventoryService,
  ) {}

  /**
   * Turns a priced cart into an order.
   *
   * Everything that decides money is re-read here; the request contributes
   * choices (branch, address, payment method, coupon code) and nothing else.
   * The stock check, the decrement, the order rows and the coupon redemption all
   * happen in one transaction, so an order can never exist without the stock
   * having been taken, nor stock be taken without an order to account for it.
   */
  async checkout(userId: string, input: CheckoutInput): Promise<OrderDto> {
    const priced = await this.pricing.priceCart(userId, {
      branchId: input.branchId,
      fulfillmentType: input.fulfillmentType,
      addressId: input.addressId ?? null,
      couponCode: input.couponCode ?? null,
    });

    const { quote, branch, address, couponId } = priced;

    if (!quote.canCheckout) throw blockerToException(quote, quote.minimumOrderAmount);

    // A coupon the customer typed but which was refused must stop checkout. The
    // quote tolerates it because a shopper still needs to see their total; going
    // on to charge the undiscounted amount they never agreed to would not do.
    if (input.couponCode && quote.couponError !== null) {
      // The rejection carries its own reason, and repeating it verbatim is what
      // lets the client say why rather than just that.
      throw AppException.conflict(quote.couponError.code as ErrorCode, quote.couponError.message);
    }

    if (hasPriceDrifted(input.expectedTotal, quote.totals.total)) {
      throw AppException.conflict(
        ERROR_CODES.PRICE_CHANGED,
        'The total changed while you were checking out. Please review the new total and try again.',
        { details: { total: [`The order now comes to ${String(quote.totals.total)} halalas.`] } },
      );
    }

    const orderId = await this.prisma.$transaction(async (tx) => {
      // Locked before the shelves so that two orders sharing a coupon queue in a
      // fixed order and cannot deadlock against each other.
      if (couponId !== null) await lockCoupon(tx, couponId);

      const shelves = await lockShelves(tx, branch.id, quote.items);
      assertStillBuyable(quote.items, shelves);

      const orderNumber = await nextOrderNumber(tx);

      const order = await tx.order.create({
        data: {
          orderNumber,
          customerId: userId,
          branchId: branch.id,
          status: 'pending',
          paymentStatus: initialPaymentStatus(),
          paymentMethod: input.paymentMethod,
          fulfillmentType: input.fulfillmentType,
          subtotal: quote.totals.subtotal,
          discountAmount: quote.totals.discount,
          taxableAmount: quote.totals.taxableAmount,
          vatAmount: quote.totals.vatAmount,
          deliveryFee: quote.totals.deliveryFee,
          total: quote.totals.total,
          vatBasisPoints: quote.totals.vatBasisPoints,
          pricesIncludeVat: quote.totals.pricesIncludeVat,
          couponId,
          couponCode: quote.coupon?.code ?? null,
          addressId: address?.id ?? null,
          ...(address === null ? {} : toAddressSnapshot(address)),
          notes: input.notes ?? null,
          items: { createMany: { data: toOrderItemData(quote.items) } },
        },
        select: { id: true },
      });

      // Stock leaves the shelf the moment the order exists. Reserving it any
      // later would let two customers be promised the same last item.
      for (const line of quote.items) {
        const shelf = shelves.get(line.productId);
        if (shelf === undefined) continue;
        await this.inventory.applyLockedDelta(tx, {
          branchProductId: shelf.id,
          branchId: branch.id,
          productId: line.productId,
          before: shelf.stock_quantity,
          delta: -line.quantity,
          reason: 'order_placed',
          actorId: userId,
          orderId: order.id,
        });
      }

      if (couponId !== null && quote.coupon !== null) {
        await tx.couponRedemption.create({
          data: {
            couponId,
            userId,
            orderId: order.id,
            discountAmount: quote.coupon.discount,
          },
        });
        await tx.coupon.update({
          where: { id: couponId },
          data: { currentUsage: { increment: 1 } },
        });
      }

      await tx.orderStatusEvent.create({
        data: {
          orderId: order.id,
          fromStatus: null,
          toStatus: 'pending',
          actorId: userId,
          actorRole: 'customer',
        },
      });

      // The cart has become the order, so it must not survive as a second copy
      // the customer could check out again.
      await tx.cartItem.deleteMany({ where: { cart: { userId, branchId: branch.id } } });

      return order.id;
    }, TRANSACTION_OPTIONS);

    const saved = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });

    return toOrderDto(saved);
  }
}

/* --------------------------------- helpers -------------------------------- */

/**
 * Locks every shelf row this order touches, in a fixed product order.
 *
 * The ordering is what prevents deadlock: two orders holding overlapping baskets
 * would otherwise each hold a row the other needs. Sorting means they contend on
 * the same row first, and one simply waits.
 */
async function lockShelves(
  tx: Prisma.TransactionClient,
  branchId: string,
  lines: readonly CartLine[],
): Promise<Map<string, LockedShelf>> {
  const productIds = [...lines.map((line) => line.productId)].sort();
  if (productIds.length === 0) return new Map();

  const rows = await tx.$queryRaw<LockedShelf[]>`
    SELECT bp.id, bp.product_id, bp.stock_quantity, bp.price, bp.is_available,
           p.base_price, p.is_active AS product_is_active, p.deleted_at AS product_deleted_at
    FROM branch_products bp
    JOIN products p ON p.id = bp.product_id
    WHERE bp.branch_id = ${branchId}::uuid
      AND bp.product_id = ANY(${productIds}::uuid[])
    ORDER BY bp.product_id
    FOR UPDATE OF bp
  `;

  return new Map(rows.map((row) => [row.product_id, row]));
}

/**
 * Re-checks, against the locked rows, everything the quote asserted.
 *
 * The quote was read without locks and may be seconds old. This is the check
 * that actually protects the shelf: it is the first read after the row is held,
 * so nothing can change between it and the decrement below.
 */
function assertStillBuyable(lines: readonly CartLine[], shelves: Map<string, LockedShelf>): void {
  const short: Array<{ productId: string; requested: number; available: number }> = [];

  for (const line of lines) {
    const shelf = shelves.get(line.productId);

    if (
      shelf === undefined ||
      !shelf.is_available ||
      !shelf.product_is_active ||
      shelf.product_deleted_at !== null
    ) {
      throw AppException.conflict(
        ERROR_CODES.PRODUCT_UNAVAILABLE,
        'One of the products in your basket is no longer available at this branch.',
        { items: [{ productId: line.productId, requested: line.quantity, available: 0 }] },
      );
    }

    // The price is re-read from the locked row, so a repricing that landed
    // between the quote and now is caught rather than charged at the old figure.
    const unitPrice = shelf.price ?? shelf.base_price;
    if (unitPrice !== line.unitPrice) {
      throw AppException.conflict(
        ERROR_CODES.PRICE_CHANGED,
        'A price in your basket changed just now. Please review your cart and try again.',
      );
    }

    if (shelf.stock_quantity < line.quantity) {
      short.push({
        productId: line.productId,
        requested: line.quantity,
        available: shelf.stock_quantity,
      });
    }
  }

  if (short.length > 0) {
    throw AppException.conflict(
      ERROR_CODES.INSUFFICIENT_STOCK,
      short.length === 1 && short[0]?.available === 0
        ? 'A product in your basket has just sold out.'
        : 'There is no longer enough stock for your basket.',
      { items: short },
    );
  }
}

/**
 * Serialises redemptions of one coupon.
 *
 * Without this, two simultaneous checkouts would both read the same usage count
 * and both believe they were within a single-use limit.
 */
async function lockCoupon(tx: Prisma.TransactionClient, couponId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM coupons WHERE id = ${couponId}::uuid FOR UPDATE`;
}

/**
 * Draws the human-facing reference from a Postgres sequence rather than counting
 * existing orders, so concurrent checkouts can never be handed the same number.
 */
async function nextOrderNumber(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ next_order_number: string }>>`
    SELECT next_order_number()
  `;
  const value = rows[0]?.next_order_number;
  if (value === undefined) {
    throw new AppException(ERROR_CODES.INTERNAL_ERROR, 500, 'Could not allocate an order number');
  }
  return value;
}

/**
 * Turns the quote's refusal into the error that names the actual obstacle, so
 * the client can send the customer to the screen that fixes it.
 */
function blockerToException(quote: QuoteDto, minimum: number): AppException {
  const blockers = quote.blockers;

  if (blockers.includes('cart_empty')) {
    return AppException.conflict(ERROR_CODES.CART_EMPTY, 'Your basket is empty.');
  }
  if (blockers.includes('item_issues')) return itemIssueToException(quote.items);
  if (blockers.includes('address_required')) {
    return AppException.validation({ addressId: ['A delivery address is required.'] });
  }
  if (blockers.includes('out_of_coverage')) {
    return AppException.conflict(
      ERROR_CODES.ADDRESS_OUT_OF_COVERAGE,
      'This branch does not deliver to that address.',
    );
  }
  if (blockers.includes('below_minimum')) {
    return AppException.conflict(
      ERROR_CODES.MINIMUM_ORDER_NOT_MET,
      `This branch has a minimum order of ${String(minimum)} halalas.`,
    );
  }
  if (blockers.includes('branch_closed')) {
    return AppException.conflict(ERROR_CODES.BRANCH_CLOSED, 'This branch is currently closed.');
  }
  return AppException.conflict(ERROR_CODES.VALIDATION_FAILED, 'This order cannot be placed.');
}

/**
 * A shortage reports as a shortage whichever gate caught it.
 *
 * A checkout that loses the race can be refused in two places: here, when the
 * quote is re-priced and the shelf already reads empty, or inside the
 * transaction, when the locked row turns out to be short. Both are the same
 * event to a customer, so both must carry `INSUFFICIENT_STOCK` - otherwise a
 * client branching on the code shows "no longer sold" to someone who was simply
 * beaten to the last unit.
 *
 * A genuinely withdrawn product is a different answer and keeps its own code,
 * so it is only reported when no line is merely short.
 */
function itemIssueToException(items: readonly CartLine[]): AppException {
  const short = items.filter(
    (line) => line.issue === 'out_of_stock' || line.issue === 'insufficient_stock',
  );

  if (short.length > 0) {
    return AppException.conflict(
      ERROR_CODES.INSUFFICIENT_STOCK,
      'Some items in your basket are no longer in stock. Please review your cart.',
      {
        items: short.map((line) => ({
          productId: line.productId,
          requested: line.quantity,
          available: line.availableQuantity,
        })),
      },
    );
  }

  return AppException.conflict(
    ERROR_CODES.PRODUCT_UNAVAILABLE,
    'Some items in your basket are no longer available. Please review your cart.',
    {
      items: items
        .filter((line) => line.issue !== null)
        .map((line) => ({
          productId: line.productId,
          requested: line.quantity,
          available: line.availableQuantity,
        })),
    },
  );
}
