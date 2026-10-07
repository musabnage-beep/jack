import {
  effectivePrice,
  isPurchasable,
  type CartDto,
  type CartLine,
  type CartLineIssue,
} from '@jack/contracts';
import type { BranchProduct, CartItem, Product } from '@prisma/client';

/**
 * Cart row -> API shape.
 *
 * A cart line stores a quantity and nothing else. The price, the availability
 * and the stock ceiling are all resolved from the branch shelf on every read,
 * so a client that has been open since yesterday sees today's prices.
 */

export type CartItemRow = CartItem & {
  product: Product & { branchProducts: BranchProduct[] };
};

export function toCartLine(row: CartItemRow): CartLine {
  const branchProduct = row.product.branchProducts[0] ?? null;
  const unitPrice = effectivePrice({
    branchPrice: branchProduct?.price ?? null,
    basePrice: row.product.basePrice,
  });
  const availableQuantity = branchProduct?.stockQuantity ?? 0;

  return {
    id: row.id,
    productId: row.productId,
    name: {
      ar: row.product.nameAr,
      ...(row.product.nameEn === null ? {} : { en: row.product.nameEn }),
    },
    sku: row.product.sku,
    imageUrl: row.product.images[0] ?? null,
    unit: row.product.unit,
    stepQuantity: row.product.stepQuantity,
    quantity: row.quantity,
    unitPrice,
    lineTotal: unitPrice * row.quantity,
    availableQuantity,
    issue: lineIssue(row, branchProduct, availableQuantity),
  };
}

/**
 * Why a line cannot be bought as it stands.
 *
 * The three cases are separated because they need different remedies: an
 * unavailable product must be removed, an out-of-stock one may come back, and
 * an over-ordered one only needs its quantity reduced.
 */
function lineIssue(
  row: CartItemRow,
  branchProduct: BranchProduct | null,
  availableQuantity: number,
): CartLineIssue | null {
  const buyable = isPurchasable({
    productIsActive: row.product.isActive,
    productDeletedAt: row.product.deletedAt,
    branchProduct,
  });

  if (!buyable) {
    // "Out of stock" is claimed only when an empty shelf is the *sole* reason.
    // A withdrawn or deleted product may never come back, so inviting the
    // customer to wait for it would be a lie.
    const soldOutOnly =
      row.product.isActive &&
      row.product.deletedAt === null &&
      branchProduct !== null &&
      branchProduct.isAvailable;

    return soldOutOnly ? 'out_of_stock' : 'unavailable';
  }

  return row.quantity > availableQuantity ? 'insufficient_stock' : null;
}

/**
 * The subtotal counts only lines that could actually be bought, so the figure
 * shown is one the customer can genuinely pay. `hasIssues` is what tells the
 * client to block checkout and highlight the offending lines.
 */
export function toCartDto(cartId: string | null, branchId: string, rows: CartItemRow[]): CartDto {
  const items = rows.map(toCartLine);
  const usable = items.filter((item) => item.issue === null);

  return {
    id: cartId,
    branchId,
    items,
    itemCount: items.length,
    unitCount: items.reduce((total, item) => total + item.quantity, 0),
    subtotal: usable.reduce((total, item) => total + item.lineTotal, 0),
    hasIssues: usable.length !== items.length,
  };
}
