import {
  displayCompareAtPrice,
  effectivePrice,
  isOpenAt,
  isPurchasable,
  type BranchDetail,
  type BranchSummary,
  type CategoryNode,
  type InventoryMovementRecord,
  type LocalizedText,
  type ProductDetail,
  type ProductListItem,
} from '@jack/contracts';
import type {
  Branch,
  BranchHours,
  BranchProduct,
  Category,
  InventoryMovement,
  Product,
} from '@prisma/client';

/**
 * Prisma row -> API shape.
 *
 * Every derived value the clients display is computed here, once. A client is
 * never handed the raw ingredients of a price and asked to assemble it.
 */

/** Columns are stored split (`name_ar`/`name_en`); the API speaks one object. */
function localized(ar: string, en: string | null): LocalizedText {
  return en === null ? { ar } : { ar, en };
}

export function toBranchSummary(branch: Branch): BranchSummary {
  return {
    id: branch.id,
    code: branch.code,
    name: localized(branch.nameAr, branch.nameEn),
    address: localized(branch.addressAr, branch.addressEn),
    city: localized(branch.cityAr, branch.cityEn),
    phone: branch.phone,
    coordinates: { latitude: branch.latitude, longitude: branch.longitude },
    deliveryFee: branch.deliveryFee,
    freeDeliveryThreshold: branch.freeDeliveryThreshold,
    minimumOrderAmount: branch.minimumOrderAmount,
    preparationMinutes: branch.preparationMinutes,
    deliveryRadiusMeters: branch.deliveryRadiusMeters,
    isActive: branch.isActive,
  };
}

export function toBranchDetail(
  branch: Branch & { hours: BranchHours[] },
  now: Date = new Date(),
): BranchDetail {
  const hours = [...branch.hours]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .map((entry) => ({
      dayOfWeek: entry.dayOfWeek,
      opensAt: entry.opensAt,
      closesAt: entry.closesAt,
      isClosed: entry.isClosed,
    }));

  return {
    ...toBranchSummary(branch),
    hours,
    isOpenNow: isOpenAt(hours, riyadhWallClock(now)),
  };
}

/**
 * Opening hours are stored as Riyadh wall-clock strings, so "now" has to be
 * expressed the same way. Reading it off the server's own clock would make the
 * answer depend on where the container happens to run.
 */
export function riyadhWallClock(now: Date): { dayOfWeek: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Riyadh',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';

  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Intl renders midnight as "24" in some ICU versions; normalise it to 0.
  const hour = Number(lookup('hour')) % 24;

  return {
    dayOfWeek: Math.max(0, days.indexOf(lookup('weekday'))),
    minutes: hour * 60 + Number(lookup('minute')),
  };
}

export function toCategoryNode(category: Category, children: CategoryNode[] = []): CategoryNode {
  return {
    id: category.id,
    slug: category.slug,
    name: localized(category.nameAr, category.nameEn),
    imageUrl: category.imageUrl,
    iconName: category.iconName,
    parentId: category.parentId,
    sortOrder: category.sortOrder,
    isActive: category.isActive,
    children,
  };
}

/** Rebuilds the parent/child tree from a flat, already-sorted query result. */
export function toCategoryTree(categories: Category[]): CategoryNode[] {
  const nodes = new Map<string, CategoryNode>();
  for (const category of categories) {
    nodes.set(category.id, toCategoryNode(category));
  }

  const roots: CategoryNode[] = [];
  for (const category of categories) {
    const node = nodes.get(category.id);
    if (node === undefined) continue;

    // A child whose parent was filtered out (inactive, deleted) is promoted to
    // a root rather than silently vanishing from the catalogue.
    const parent = category.parentId === null ? undefined : nodes.get(category.parentId);
    if (parent === undefined) roots.push(node);
    else parent.children.push(node);
  }

  return roots;
}

export type ProductRow = Product & { branchProducts: BranchProduct[] };

/**
 * @param includeStock staff see exact counts; customers see only in/out of stock,
 * because a live stock number is competitive information.
 */
export function toProductListItem(product: ProductRow, includeStock: boolean): ProductListItem {
  const branchProduct = product.branchProducts[0] ?? null;
  const price = effectivePrice({
    branchPrice: branchProduct?.price ?? null,
    basePrice: product.basePrice,
  });

  const purchasable = isPurchasable({
    productIsActive: product.isActive,
    productDeletedAt: product.deletedAt,
    branchProduct,
  });

  return {
    id: product.id,
    sku: product.sku,
    slug: product.slug,
    name: localized(product.nameAr, product.nameEn),
    categoryId: product.categoryId,
    images: product.images,
    unit: product.unit,
    stepQuantity: product.stepQuantity,
    price,
    compareAtPrice: displayCompareAtPrice(product.compareAtPrice, price),
    isPurchasable: purchasable,
    inStock: (branchProduct?.stockQuantity ?? 0) > 0,
    ...(includeStock ? { stockQuantity: branchProduct?.stockQuantity ?? 0 } : {}),
  };
}

export function toProductDetail(product: ProductRow, includeStock: boolean): ProductDetail {
  const branchProduct = product.branchProducts[0] ?? null;

  return {
    ...toProductListItem(product, includeStock),
    description:
      product.descriptionAr === null
        ? null
        : localized(product.descriptionAr, product.descriptionEn),
    barcode: product.barcode,
    basePrice: product.basePrice,
    isActive: product.isActive,
    sortOrder: product.sortOrder,
    // Branch-listing fields travel together and only to staff: a customer has no
    // use for the reorder point, and the override price would tell them what the
    // branch chose to do rather than what they will pay.
    ...(includeStock && branchProduct !== null
      ? {
          lowStockThreshold: branchProduct.lowStockThreshold,
          branchPrice: branchProduct.price,
          isAvailable: branchProduct.isAvailable,
        }
      : {}),
  };
}

export function toInventoryMovementRecord(
  movement: InventoryMovement & { product: Pick<Product, 'nameAr' | 'nameEn'> },
): InventoryMovementRecord {
  return {
    id: movement.id,
    branchId: movement.branchId,
    productId: movement.productId,
    productName: localized(movement.product.nameAr, movement.product.nameEn),
    delta: movement.delta,
    quantityBefore: movement.quantityBefore,
    quantityAfter: movement.quantityAfter,
    reason: movement.reason,
    note: movement.note,
    orderId: movement.orderId,
    actorId: movement.actorId,
    createdAt: movement.createdAt.toISOString(),
  };
}
