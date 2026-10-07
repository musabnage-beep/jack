import { describe, expect, it } from 'vitest';
import type { BranchProduct, Product } from '@prisma/client';

import { toCartDto, toCartLine, type CartItemRow } from '../cart.mapper';

/* Builders name only the field under test; everything else is a benign default. */

function branchProduct(overrides: Partial<BranchProduct> = {}): BranchProduct {
  return {
    id: 'bp1',
    branchId: 'b1',
    productId: 'p1',
    price: null,
    stockQuantity: 10,
    lowStockThreshold: 3,
    isAvailable: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    sku: 'SKU-1',
    slug: 'product-one',
    barcode: null,
    nameAr: 'منتج',
    nameEn: 'Product',
    descriptionAr: null,
    descriptionEn: null,
    categoryId: 'c1',
    basePrice: 1000,
    compareAtPrice: null,
    unit: 'piece',
    stepQuantity: 1,
    images: [],
    isActive: true,
    sortOrder: 0,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function line(
  quantity: number,
  productOverrides: Partial<Product> = {},
  shelf: BranchProduct[] = [branchProduct()],
): CartItemRow {
  return {
    id: `ci-${quantity}`,
    cartId: 'cart-1',
    productId: productOverrides.id ?? 'p1',
    quantity,
    createdAt: new Date(),
    updatedAt: new Date(),
    product: { ...product(productOverrides), branchProducts: shelf },
  };
}

describe('toCartLine', () => {
  it('prices the line from the branch shelf, not the catalogue', () => {
    const result = toCartLine(line(3, {}, [branchProduct({ price: 800 })]));
    expect(result.unitPrice).toBe(800);
    expect(result.lineTotal).toBe(2400);
  });

  it('falls back to the catalogue price when the branch sets none', () => {
    expect(toCartLine(line(2, { basePrice: 1250 })).unitPrice).toBe(1250);
  });

  it('reports how many the branch can actually supply', () => {
    expect(toCartLine(line(1, {}, [branchProduct({ stockQuantity: 4 })])).availableQuantity).toBe(
      4,
    );
  });

  it('takes the first image as the thumbnail', () => {
    expect(toCartLine(line(1, { images: ['a.jpg', 'b.jpg'] })).imageUrl).toBe('a.jpg');
  });

  it('has no thumbnail when the product has no images', () => {
    expect(toCartLine(line(1)).imageUrl).toBeNull();
  });

  it('leaves a line that can be bought unflagged', () => {
    expect(toCartLine(line(2, {}, [branchProduct({ stockQuantity: 5 })])).issue).toBeNull();
  });

  it('flags a line that asks for more than the branch has', () => {
    const result = toCartLine(line(5, {}, [branchProduct({ stockQuantity: 2 })]));
    expect(result.issue).toBe('insufficient_stock');
    expect(result.availableQuantity).toBe(2);
  });

  it('distinguishes "sold out" from "withdrawn"', () => {
    // The branch still lists it and simply has none left; it may come back.
    const soldOut = toCartLine(line(1, {}, [branchProduct({ stockQuantity: 0 })]));
    // The branch has taken it off the shelf; the customer must remove the line.
    const withdrawn = toCartLine(line(1, {}, [branchProduct({ isAvailable: false })]));

    expect(soldOut.issue).toBe('out_of_stock');
    expect(withdrawn.issue).toBe('unavailable');
  });

  it('flags a product the branch has never carried as unavailable', () => {
    expect(toCartLine(line(1, {}, [])).issue).toBe('unavailable');
  });

  it('flags a soft-deleted product as unavailable', () => {
    expect(toCartLine(line(1, { deletedAt: new Date() })).issue).toBe('unavailable');
  });

  it('omits the English name entirely when there is none', () => {
    expect(toCartLine(line(1, { nameEn: null })).name).toEqual({ ar: 'منتج' });
  });
});

describe('toCartDto', () => {
  it('returns an empty cart for a customer who has added nothing', () => {
    const cart = toCartDto(null, 'b1', []);
    expect(cart).toMatchObject({ id: null, itemCount: 0, subtotal: 0, hasIssues: false });
  });

  it('counts lines and units separately', () => {
    const cart = toCartDto('cart-1', 'b1', [line(2, { id: 'p1' }), line(3, { id: 'p2' })]);
    expect(cart.itemCount).toBe(2);
    expect(cart.unitCount).toBe(5);
  });

  it('sums a healthy cart', () => {
    const cart = toCartDto('cart-1', 'b1', [
      line(2, { id: 'p1', basePrice: 1000 }),
      line(1, { id: 'p2', basePrice: 500 }),
    ]);
    expect(cart.subtotal).toBe(2500);
    expect(cart.hasIssues).toBe(false);
  });

  it('leaves an unbuyable line out of the subtotal', () => {
    // Showing a total that includes something we cannot sell would quote a price
    // the customer is not allowed to pay.
    const cart = toCartDto('cart-1', 'b1', [
      line(1, { id: 'p1', basePrice: 1000 }),
      line(1, { id: 'p2', basePrice: 9999 }, [branchProduct({ stockQuantity: 0 })]),
    ]);

    expect(cart.subtotal).toBe(1000);
    expect(cart.hasIssues).toBe(true);
    expect(cart.itemCount).toBe(2);
  });
});
