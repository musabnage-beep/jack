import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  isValidQuantityStep,
  type AddCartItemInput,
  type CartDto,
} from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { toCartDto } from './cart.mapper';

/**
 * The cart is server-owned.
 *
 * A client sends product ids and quantities; it never sends a price and never
 * holds a total the server has not produced. Every read re-resolves the price
 * and the stock ceiling from the branch shelf, so an old client cannot check out
 * at yesterday's price.
 */

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string, branchId: string): Promise<CartDto> {
    await this.assertBranchExists(branchId);

    const cart = await this.prisma.cart.findUnique({
      where: { userId_branchId: { userId, branchId } },
      include: {
        items: {
          // Only this branch's shelf row, so the mapper prices the line against
          // the branch the customer is actually shopping.
          include: { product: { include: { branchProducts: { where: { branchId } } } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    // A customer who has never added anything gets an empty cart rather than a
    // 404, because "no cart yet" is not an error condition.
    if (cart === null) return toCartDto(null, branchId, []);

    return toCartDto(cart.id, branchId, cart.items);
  }

  /**
   * Adds to the line rather than replacing it, which is what pressing "add"
   * twice on a product page is understood to mean.
   */
  async addItem(userId: string, branchId: string, input: AddCartItemInput): Promise<CartDto> {
    const shelf = await this.requireShelf(branchId, input.productId);

    const cart = await this.prisma.cart.upsert({
      where: { userId_branchId: { userId, branchId } },
      create: { userId, branchId },
      update: {},
    });

    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId: input.productId } },
    });

    const quantity = (existing?.quantity ?? 0) + input.quantity;

    assertStep(quantity, shelf.product.stepQuantity);
    assertMaxLine(quantity);
    assertStock(input.productId, quantity, shelf.branchProduct.stockQuantity);

    await this.prisma.cartItem.upsert({
      where: { cartId_productId: { cartId: cart.id, productId: input.productId } },
      create: { cartId: cart.id, productId: input.productId, quantity },
      update: { quantity },
    });

    return this.get(userId, branchId);
  }

  /** Sets an exact quantity. Zero is the documented way to remove a line. */
  async setQuantity(
    userId: string,
    branchId: string,
    productId: string,
    quantity: number,
  ): Promise<CartDto> {
    const cart = await this.requireCart(userId, branchId);

    if (quantity === 0) return this.removeItem(userId, branchId, productId);

    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId } },
    });
    if (existing === null) throw AppException.notFound('Cart item');

    const shelf = await this.requireShelf(branchId, productId);

    assertStep(quantity, shelf.product.stepQuantity);
    assertMaxLine(quantity);
    assertStock(productId, quantity, shelf.branchProduct.stockQuantity);

    await this.prisma.cartItem.update({ where: { id: existing.id }, data: { quantity } });

    return this.get(userId, branchId);
  }

  async removeItem(userId: string, branchId: string, productId: string): Promise<CartDto> {
    const cart = await this.requireCart(userId, branchId);

    // deleteMany, not delete: removing a line that is already gone is the
    // outcome the caller wanted, not a 404.
    await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id, productId } });

    return this.get(userId, branchId);
  }

  async clear(userId: string, branchId: string): Promise<void> {
    const cart = await this.prisma.cart.findUnique({
      where: { userId_branchId: { userId, branchId } },
    });
    if (cart === null) return;

    await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
  }

  /* -------------------------------- helpers ------------------------------- */

  private async requireCart(userId: string, branchId: string): Promise<{ id: string }> {
    const cart = await this.prisma.cart.findUnique({
      where: { userId_branchId: { userId, branchId } },
      select: { id: true },
    });
    if (cart === null) throw AppException.notFound('Cart');
    return cart;
  }

  /**
   * Resolves a product on a branch's shelf, refusing anything a customer is not
   * allowed to buy. Adding an unbuyable product would only defer the failure to
   * checkout, where it is far more annoying.
   */
  private async requireShelf(
    branchId: string,
    productId: string,
  ): Promise<{
    product: { stepQuantity: number };
    branchProduct: { stockQuantity: number };
  }> {
    await this.assertBranchExists(branchId);

    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: { branchProducts: { where: { branchId } } },
    });

    if (product === null) throw AppException.notFound('Product');

    const branchProduct = product.branchProducts[0];
    if (branchProduct === undefined) {
      throw new AppException(
        ERROR_CODES.PRODUCT_NOT_IN_BRANCH,
        404,
        'This branch does not carry that product',
      );
    }

    if (!product.isActive || !branchProduct.isAvailable) {
      throw new AppException(
        ERROR_CODES.PRODUCT_UNAVAILABLE,
        409,
        'This product is not available at the moment',
      );
    }

    return { product, branchProduct };
  }

  private async assertBranchExists(branchId: string): Promise<void> {
    const count = await this.prisma.branch.count({
      where: { id: branchId, deletedAt: null, isActive: true },
    });
    if (count === 0) throw AppException.notFound('Branch');
  }
}

/** Loose goods are sold in steps, e.g. 250 g at a time. */
function assertStep(quantity: number, stepQuantity: number): void {
  if (!isValidQuantityStep(quantity, stepQuantity)) {
    throw AppException.validation({
      quantity: [`This product is sold in multiples of ${stepQuantity}.`],
    });
  }
}

function assertMaxLine(quantity: number): void {
  if (quantity > 99) {
    throw AppException.validation({ quantity: ['Maximum 99 units per line.'] });
  }
}

/**
 * Refuses to hold more than the branch has. The cart is checked here as well as
 * at checkout because stock is only truly reserved at checkout, and telling the
 * customer early is the whole point of showing a live cart.
 */
function assertStock(productId: string, requested: number, available: number): void {
  if (requested <= available) return;

  throw AppException.conflict(
    ERROR_CODES.INSUFFICIENT_STOCK,
    available === 0
      ? 'This product is out of stock at this branch'
      : `Only ${available} left at this branch`,
    { items: [{ productId, requested, available }] },
  );
}
