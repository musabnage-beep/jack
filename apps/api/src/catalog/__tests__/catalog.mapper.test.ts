import { describe, expect, it } from 'vitest';
import type { BranchProduct, Category, Product } from '@prisma/client';

import {
  riyadhWallClock,
  toCategoryTree,
  toProductDetail,
  toProductListItem,
  type ProductRow,
} from '../catalog.mapper';

/* Builders that name only what a test actually cares about; everything else is
 * a harmless default, so a failure points at the field under test. */

function category(overrides: Partial<Category> & Pick<Category, 'id'>): Category {
  return {
    nameAr: 'فئة',
    nameEn: null,
    slug: `slug-${overrides.id}`,
    imageUrl: null,
    iconName: null,
    parentId: null,
    sortOrder: 0,
    isActive: true,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function branchProduct(overrides: Partial<BranchProduct> = {}): BranchProduct {
  return {
    id: 'bp1',
    branchId: 'b1',
    productId: 'p1',
    price: null,
    stockQuantity: 5,
    lowStockThreshold: 3,
    isAvailable: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function product(overrides: Partial<Product> = {}, branchRows: BranchProduct[] = []): ProductRow {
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
    branchProducts: branchRows,
  };
}

describe('riyadhWallClock', () => {
  it('reads the wall clock in Riyadh, not on the server', () => {
    // 09:30 UTC is 12:30 in Riyadh (UTC+3), which has no daylight saving.
    expect(riyadhWallClock(new Date('2026-01-15T09:30:00Z')).minutes).toBe(12 * 60 + 30);
  });

  it('rolls the day over when Riyadh is already tomorrow', () => {
    // Thursday 22:00 UTC is Friday 01:00 in Riyadh.
    const friday = riyadhWallClock(new Date('2026-01-15T22:00:00Z'));
    expect(friday.dayOfWeek).toBe(5);
    expect(friday.minutes).toBe(60);
  });

  it('reports midnight as zero rather than 1440', () => {
    // 21:00 UTC is exactly midnight in Riyadh.
    expect(riyadhWallClock(new Date('2026-01-15T21:00:00Z')).minutes).toBe(0);
  });

  it('numbers Sunday as zero', () => {
    expect(riyadhWallClock(new Date('2026-01-18T09:00:00Z')).dayOfWeek).toBe(0);
  });
});

describe('toCategoryTree', () => {
  it('nests children under their parent', () => {
    const tree = toCategoryTree([
      category({ id: 'root' }),
      category({ id: 'child', parentId: 'root' }),
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0]?.children.map((node) => node.id)).toEqual(['child']);
  });

  it('promotes an orphan rather than dropping it from the catalogue', () => {
    // The parent was filtered out by the query, e.g. because it is inactive.
    const tree = toCategoryTree([category({ id: 'child', parentId: 'missing' })]);

    expect(tree.map((node) => node.id)).toEqual(['child']);
  });

  it('preserves the order the query returned', () => {
    const tree = toCategoryTree([
      category({ id: 'a' }),
      category({ id: 'b' }),
      category({ id: 'c' }),
    ]);

    expect(tree.map((node) => node.id)).toEqual(['a', 'b', 'c']);
  });

  it('returns nothing for an empty catalogue', () => {
    expect(toCategoryTree([])).toEqual([]);
  });
});

describe('toProductListItem', () => {
  it('prefers the branch price over the catalogue price', () => {
    const item = toProductListItem(
      product({ basePrice: 1000 }, [branchProduct({ price: 800 })]),
      false,
    );
    expect(item.price).toBe(800);
  });

  it('falls back to the catalogue price when the branch sets none', () => {
    const item = toProductListItem(product({ basePrice: 1000 }, [branchProduct()]), false);
    expect(item.price).toBe(1000);
  });

  it('hides the exact stock count from customers', () => {
    const item = toProductListItem(product({}, [branchProduct({ stockQuantity: 42 })]), false);
    expect(item.stockQuantity).toBeUndefined();
    expect(item.inStock).toBe(true);
  });

  it('shows the exact stock count to staff', () => {
    const item = toProductListItem(product({}, [branchProduct({ stockQuantity: 42 })]), true);
    expect(item.stockQuantity).toBe(42);
  });

  it('reports zero stock to staff for a product the branch does not carry', () => {
    const item = toProductListItem(product({}, []), true);
    expect(item.stockQuantity).toBe(0);
    expect(item.isPurchasable).toBe(false);
  });

  it('suppresses a "was" price that a branch discount has overtaken', () => {
    // The branch charges 900 but the catalogue "was" price is only 950; showing
    // it would advertise a 50 halala saving that the customer is not getting.
    const item = toProductListItem(
      product({ basePrice: 1000, compareAtPrice: 950 }, [branchProduct({ price: 960 })]),
      false,
    );
    expect(item.compareAtPrice).toBeNull();
  });

  it('keeps a "was" price that is genuinely higher', () => {
    const item = toProductListItem(
      product({ basePrice: 1000, compareAtPrice: 1500 }, [branchProduct()]),
      false,
    );
    expect(item.compareAtPrice).toBe(1500);
  });

  it('marks an unavailable shelf as not purchasable even with stock on it', () => {
    const item = toProductListItem(
      product({}, [branchProduct({ stockQuantity: 10, isAvailable: false })]),
      false,
    );
    expect(item.isPurchasable).toBe(false);
    expect(item.inStock).toBe(true);
  });

  it('marks a soft-deleted product as not purchasable', () => {
    const item = toProductListItem(product({ deletedAt: new Date() }, [branchProduct()]), false);
    expect(item.isPurchasable).toBe(false);
  });
});

describe('toProductDetail', () => {
  it('omits the description entirely when there is none', () => {
    expect(toProductDetail(product({}, [branchProduct()]), false).description).toBeNull();
  });

  it('withholds the reorder point from customers', () => {
    expect(
      toProductDetail(product({}, [branchProduct()]), false).lowStockThreshold,
    ).toBeUndefined();
  });

  it('gives staff the reorder point they manage against', () => {
    const detail = toProductDetail(product({}, [branchProduct({ lowStockThreshold: 7 })]), true);
    expect(detail.lowStockThreshold).toBe(7);
  });

  it('always reports the catalogue price alongside the branch price', () => {
    const detail = toProductDetail(
      product({ basePrice: 1000 }, [branchProduct({ price: 800 })]),
      true,
    );
    expect(detail.basePrice).toBe(1000);
    expect(detail.price).toBe(800);
  });
});
