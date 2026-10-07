import { Injectable } from '@nestjs/common';
import {
  computeOrderTotals,
  distanceMeters,
  isOpenAt,
  resolveDeliveryFee,
  type CartLine,
  type CouponRejection,
  type CouponSummary,
  type FulfillmentType,
  type QuoteBlocker,
  type QuoteDto,
  type QuoteOrderInput,
} from '@jack/contracts';
import type { Address, Branch } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { riyadhWallClock } from '../catalog/catalog.mapper';
import { SettingsService } from '../settings/settings.service';
import { CartService } from './cart.service';
import { CouponsService } from '../promotions/coupons.service';

/**
 * The pricing authority.
 *
 * Both the quote endpoint and checkout call `priceCart`, so the number a
 * customer is shown on the confirmation screen is produced by the same code
 * that will charge them. Nothing here reads a client-supplied amount.
 */

export type PricedCart = {
  quote: QuoteDto;
  /** The coupon row to record a redemption against, if one applied. */
  couponId: string | null;
  /** Set only when the customer is having the order delivered. */
  address: Address | null;
  branch: Branch;
};

@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cart: CartService,
    private readonly coupons: CouponsService,
    private readonly settings: SettingsService,
  ) {}

  async quote(userId: string, input: QuoteOrderInput): Promise<QuoteDto> {
    const priced = await this.priceCart(userId, input);
    return priced.quote;
  }

  /**
   * Prices the customer's cart under a set of fulfilment choices.
   *
   * Deliberately does not throw for a bad coupon, a closed branch or a basket
   * below the minimum: those are answers, not failures, and the customer still
   * needs to see the rest of the numbers. Checkout turns `canCheckout === false`
   * into the appropriate error itself.
   */
  async priceCart(userId: string, input: QuoteOrderInput): Promise<PricedCart> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: input.branchId, deletedAt: null, isActive: true },
      include: { hours: true },
    });
    if (branch === null) throw AppException.notFound('Branch');

    const cart = await this.cart.get(userId, input.branchId);
    const address = await this.resolveAddress(userId, input);

    const { summary, rejection, couponId } = await this.applyCoupon(userId, input, cart.subtotal);

    const discount = summary?.discount ?? 0;
    const deliveryFee = resolveDeliveryFee({
      fulfillmentType: input.fulfillmentType,
      branchDeliveryFee: branch.deliveryFee,
      freeDeliveryThreshold: branch.freeDeliveryThreshold,
      subtotalAfterDiscount: cart.subtotal - discount,
    });

    const vat = await this.settings.vatConfig();
    const totals = computeOrderTotals({
      subtotal: cart.subtotal,
      discount,
      deliveryFee,
      vatBasisPoints: vat.vatBasisPoints,
      pricesIncludeVat: vat.pricesIncludeVat,
    });

    const isBranchOpen = isOpenAt(branch.hours, riyadhWallClock(new Date()));
    const withinCoverage = coverageOf(input.fulfillmentType, branch, address);

    const blockers = collectBlockers({
      items: cart.items,
      hasIssues: cart.hasIssues,
      subtotalAfterDiscount: totals.subtotal - totals.discount,
      minimumOrderAmount: branch.minimumOrderAmount,
      isBranchOpen,
      withinCoverage,
      fulfillmentType: input.fulfillmentType,
      hasAddress: address !== null,
    });

    return {
      couponId,
      address,
      branch,
      quote: {
        branchId: branch.id,
        fulfillmentType: input.fulfillmentType,
        items: cart.items,
        totals,
        coupon: summary,
        couponError: rejection,
        minimumOrderAmount: branch.minimumOrderAmount,
        meetsMinimum: !blockers.includes('below_minimum'),
        isBranchOpen,
        withinCoverage,
        canCheckout: blockers.length === 0,
        blockers,
      },
    };
  }

  /* -------------------------------- helpers ------------------------------- */

  private async applyCoupon(
    userId: string,
    input: QuoteOrderInput,
    subtotal: number,
  ): Promise<{
    summary: CouponSummary | null;
    rejection: CouponRejection | null;
    couponId: string | null;
  }> {
    if (!input.couponCode) return { summary: null, rejection: null, couponId: null };

    const outcome = await this.coupons.evaluate({
      code: input.couponCode,
      userId,
      branchId: input.branchId,
      subtotal,
    });

    return outcome.applied
      ? { summary: outcome.summary, rejection: null, couponId: outcome.coupon.id }
      : { summary: null, rejection: outcome.rejection, couponId: null };
  }

  /** An address belonging to somebody else must read as "not found", not "forbidden". */
  private async resolveAddress(userId: string, input: QuoteOrderInput): Promise<Address | null> {
    if (input.fulfillmentType === 'pickup' || !input.addressId) return null;

    const address = await this.prisma.address.findFirst({
      where: { id: input.addressId, userId, deletedAt: null },
    });
    if (address === null) throw AppException.notFound('Address');

    return address;
  }
}

/**
 * Whether the delivery address falls inside the branch's radius. Null for
 * pickup, and for delivery with no address chosen yet, because coverage is not
 * a question that has been asked.
 */
function coverageOf(
  fulfillmentType: FulfillmentType,
  branch: Branch,
  address: Address | null,
): boolean | null {
  if (fulfillmentType === 'pickup' || address === null) return null;

  const distance = distanceMeters(
    { latitude: branch.latitude, longitude: branch.longitude },
    { latitude: address.latitude, longitude: address.longitude },
  );

  return distance <= branch.deliveryRadiusMeters;
}

/**
 * Every reason checkout would be refused, in the order worth showing them: fix
 * the cart, then the spend, then the logistics.
 *
 * The minimum is tested against the subtotal *after* discount, so a coupon
 * cannot be used to slip under a branch's floor.
 */
function collectBlockers(input: {
  items: CartLine[];
  hasIssues: boolean;
  subtotalAfterDiscount: number;
  minimumOrderAmount: number;
  isBranchOpen: boolean;
  withinCoverage: boolean | null;
  fulfillmentType: FulfillmentType;
  hasAddress: boolean;
}): QuoteBlocker[] {
  const blockers: QuoteBlocker[] = [];

  if (input.items.length === 0) blockers.push('cart_empty');
  if (input.hasIssues) blockers.push('item_issues');

  // An empty cart is already blocked; adding "below minimum" as well would only
  // tell the customer their nothing is too cheap.
  if (input.items.length > 0 && input.subtotalAfterDiscount < input.minimumOrderAmount) {
    blockers.push('below_minimum');
  }

  if (!input.isBranchOpen) blockers.push('branch_closed');

  if (input.fulfillmentType === 'delivery') {
    if (!input.hasAddress) blockers.push('address_required');
    else if (input.withinCoverage === false) blockers.push('out_of_coverage');
  }

  return blockers;
}
