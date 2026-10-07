import { z } from 'zod';

import {
  INVENTORY_MOVEMENT_REASONS,
  PRODUCT_UNITS,
  type InventoryMovementReason,
  type ProductUnit,
} from '../enums.js';
import {
  coordinatesSchema,
  halalasSchema,
  localizedTextSchema,
  paginationQuerySchema,
  slugSchema,
  uuidSchema,
  type Coordinates,
  type LocalizedText,
} from './common.js';

/* --------------------------------- branches -------------------------------- */

export const branchHoursSchema = z.object({
  /** 0 = Sunday .. 6 = Saturday. */
  dayOfWeek: z.number().int().min(0).max(6),
  /** "HH:mm" in Asia/Riyadh. */
  opensAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  closesAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  isClosed: z.boolean().default(false),
});
export type BranchHours = z.infer<typeof branchHoursSchema>;

export const createBranchSchema = z.object({
  name: localizedTextSchema,
  code: slugSchema,
  address: localizedTextSchema,
  city: localizedTextSchema,
  phone: z.string().trim().min(6).max(20),
  coordinates: coordinatesSchema,
  /** Straight-line coverage radius in metres. */
  deliveryRadiusMeters: z.number().int().min(500).max(100_000),
  deliveryFee: halalasSchema,
  freeDeliveryThreshold: halalasSchema.nullable(),
  minimumOrderAmount: halalasSchema.default(0),
  /** Promised preparation time shown to the customer at checkout. */
  preparationMinutes: z.number().int().min(1).max(240).default(30),
  isActive: z.boolean().default(true),
  hours: z.array(branchHoursSchema).length(7),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

export const updateBranchSchema = createBranchSchema.partial().omit({ code: true });
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

/**
 * The part of a branch its own manager may change.
 *
 * There is no second settings table behind this. A branch's settings *are* these
 * columns on the branch row - the fee it charges, the basket it needs, the time
 * it promises, the distance it will travel, the hours it keeps - and a
 * `branch_settings` table keyed one-to-one on the branch would have been the same
 * data with a join in front of it.
 *
 * What is omitted is the point. `code`, `name`, `address`, `city`, `coordinates`
 * and `isActive` are identity and existence, not operation: moving a branch on
 * the map re-decides which customers it serves, and `isActive` is the switch that
 * takes it out of service altogether. Those stay with `PATCH /branches/:id`, which
 * is admin-only, so a branch manager cannot reshape their own catchment area or
 * close the branch.
 */
export const updateBranchSettingsSchema = createBranchSchema
  .pick({
    phone: true,
    deliveryRadiusMeters: true,
    deliveryFee: true,
    freeDeliveryThreshold: true,
    minimumOrderAmount: true,
    preparationMinutes: true,
    hours: true,
  })
  .partial()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one setting to change',
  });
export type UpdateBranchSettingsInput = z.infer<typeof updateBranchSettingsSchema>;

/**
 * The window a branch report covers.
 *
 * `branchId` is a *request*, never an authority. The server pins branch staff to
 * their own branch regardless of what arrives here, and treats its absence as
 * "every branch" only for an admin.
 */
export const branchStatsQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type BranchStatsQuery = z.infer<typeof branchStatsQuerySchema>;

/* -------------------------------- categories ------------------------------- */

export const createCategorySchema = z.object({
  name: localizedTextSchema,
  slug: slugSchema,
  imageUrl: z.string().url().nullable().optional(),
  iconName: z.string().trim().max(60).nullable().optional(),
  parentId: uuidSchema.nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = createCategorySchema.partial();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

/* --------------------------------- products -------------------------------- */

export const createProductSchema = z.object({
  name: localizedTextSchema,
  description: localizedTextSchema.partial({ ar: true }).optional(),
  slug: slugSchema,
  sku: z.string().trim().min(2).max(64),
  barcode: z.string().trim().max(64).nullable().optional(),
  categoryId: uuidSchema,
  /** Catalog-wide default. A branch may override it in branch_products. */
  basePrice: halalasSchema,
  /** Strike-through "was" price. Must exceed basePrice when present. */
  compareAtPrice: halalasSchema.nullable().optional(),
  unit: z.enum(PRODUCT_UNITS).default('piece'),
  /** Sold-by step, e.g. 0.25 kg. Stored as an integer in the unit's minor scale. */
  stepQuantity: z.number().int().min(1).default(1),
  images: z.array(z.string().url()).max(8).default([]),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = createProductSchema.partial().omit({ sku: true });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/** Per-branch price and stock. This is the row locked during checkout. */
export const upsertBranchProductSchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  /** Null means "inherit basePrice". */
  price: halalasSchema.nullable(),
  stockQuantity: z.number().int().min(0, 'Stock cannot be negative'),
  lowStockThreshold: z.number().int().min(0).default(5),
  isAvailable: z.boolean().default(true),
});
export type UpsertBranchProductInput = z.infer<typeof upsertBranchProductSchema>;

/**
 * What an admin may actually send: price, threshold and availability.
 *
 * `stockQuantity` is omitted on purpose. Stock only ever moves through the
 * inventory ledger, so accepting it here would create a second, unaudited way
 * to change a balance.
 */
export const setBranchProductSchema = upsertBranchProductSchema.omit({ stockQuantity: true });
export type SetBranchProductInput = z.infer<typeof setBranchProductSchema>;

/**
 * Stock is never set by writing an absolute number from the UI in normal operation:
 * a delta plus a reason produces an auditable movement. `stock_take` is the one
 * reason permitted to carry an absolute count.
 */
export const adjustStockSchema = z
  .object({
    branchId: uuidSchema,
    productId: uuidSchema,
    delta: z.number().int().optional(),
    absoluteQuantity: z.number().int().min(0).optional(),
    reason: z.enum(INVENTORY_MOVEMENT_REASONS),
    note: z.string().trim().max(300).optional(),
  })
  .refine(
    (data) => (data.delta === undefined) !== (data.absoluteQuantity === undefined),
    'Provide exactly one of delta or absoluteQuantity',
  )
  .refine(
    (data) => data.absoluteQuantity === undefined || data.reason === 'stock_take',
    'An absolute quantity is only allowed for a stock_take',
  )
  .refine((data) => data.delta !== 0, 'delta must not be zero');
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

/* --------------------------------- queries --------------------------------- */

export const productQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema,
  categoryId: uuidSchema.optional(),
  /** Free-text search across Arabic and English names. */
  search: z.string().trim().min(1).max(80).optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  inStockOnly: z.coerce.boolean().default(false),
  sortBy: z
    .enum(['relevance', 'price_asc', 'price_desc', 'newest', 'popular'])
    .default('relevance'),
});
export type ProductQuery = z.infer<typeof productQuerySchema>;

/**
 * The staff variant. An employee may leave `branchId` out and have their own
 * branch filled in server-side; naming someone else's is still a scope
 * violation, which the API decides, not this schema.
 */
export const staffProductQuerySchema = productQuerySchema.extend({
  branchId: uuidSchema.optional(),
});
export type StaffProductQuery = z.infer<typeof staffProductQuerySchema>;

/** A customer reading one product must say which branch they are shopping. */
export const branchScopeQuerySchema = z.object({ branchId: uuidSchema });
export type BranchScopeQuery = z.infer<typeof branchScopeQuerySchema>;

/**
 * Coordinates arriving in a query string are text until coerced, so this cannot
 * simply reuse `coordinatesSchema`.
 */
export const nearestBranchQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});
export type NearestBranchQuery = z.infer<typeof nearestBranchQuerySchema>;

export const inventoryQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  productId: uuidSchema.optional(),
  reason: z.enum(INVENTORY_MOVEMENT_REASONS).optional(),
});
export type InventoryQuery = z.infer<typeof inventoryQuerySchema>;

export const lowStockQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
});
export type LowStockQuery = z.infer<typeof lowStockQuerySchema>;

/* -------------------------------- responses -------------------------------- */

/**
 * Response shapes. The API resolves every derived value - effective price,
 * whether a product is buyable right now - so no client ever recomputes them
 * and no two clients can disagree.
 */

export type BranchSummary = {
  id: string;
  code: string;
  name: LocalizedText;
  address: LocalizedText;
  city: LocalizedText;
  phone: string;
  coordinates: Coordinates;
  deliveryFee: number;
  freeDeliveryThreshold: number | null;
  minimumOrderAmount: number;
  preparationMinutes: number;
  deliveryRadiusMeters: number;
  isActive: boolean;
  /** Present only on the nearest-branch endpoint. */
  distanceMeters?: number;
  /** Whether the address the customer asked about falls inside the radius. */
  withinCoverage?: boolean;
};

export type BranchDetail = BranchSummary & {
  hours: BranchHours[];
  /** Evaluated server-side against Asia/Riyadh, not the device clock. */
  isOpenNow: boolean;
};

/**
 * One branch's numbers, computed by the database.
 *
 * Every field here is the result of an aggregate over the branch's own rows. The
 * dashboard is handed six numbers, not six thousand orders to add up, which is
 * the whole reason this endpoint exists: the alternative - paging the orders down
 * and reducing them in the browser - gets slower every day the branch trades and
 * sends a customer's address to a screen that only wanted a count.
 *
 * Money is halalas, as everywhere else.
 */
export type BranchStatsDto = {
  branchId: string;
  code: string;
  name: LocalizedText;
  isActive: boolean;
  orderCount: number;
  /** Orders that have not reached a terminal status. */
  openOrderCount: number;
  deliveredOrderCount: number;
  cancelledOrderCount: number;
  /** Halalas, delivered orders only: cancelled ones never earned anything. */
  revenue: number;
  /** Halalas. Zero when nothing was delivered, rather than null. */
  averageOrderValue: number;
  /** Staff attached to this branch, drivers excluded - they are on `Courier`. */
  staffCount: number;
  /** Rows on this branch's shelves at or below their low-stock threshold. */
  lowStockCount: number;
};

/**
 * A report over one branch or over all of them.
 *
 * `totals` is recomputed by the database across the whole selection rather than
 * summed from `branches`, so it stays right when the list is paged or filtered.
 */
export type BranchStatsReport = {
  branches: BranchStatsDto[];
  totals: Omit<BranchStatsDto, 'branchId' | 'code' | 'name' | 'isActive'>;
};

export type CategoryNode = {
  id: string;
  slug: string;
  name: LocalizedText;
  imageUrl: string | null;
  iconName: string | null;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  children: CategoryNode[];
};

export type ProductListItem = {
  id: string;
  sku: string;
  slug: string;
  name: LocalizedText;
  categoryId: string;
  images: string[];
  unit: ProductUnit;
  stepQuantity: number;
  /** Halalas. Branch override if set, otherwise the catalog base price. */
  price: number;
  compareAtPrice: number | null;
  /** True only when active, available, in stock and the branch stocks it. */
  isPurchasable: boolean;
  inStock: boolean;
  /** Omitted for customers; staff see the real count. */
  stockQuantity?: number;
};

export type ProductDetail = ProductListItem & {
  description: LocalizedText | null;
  barcode: string | null;
  basePrice: number;
  isActive: boolean;
  sortOrder: number;
  lowStockThreshold?: number;
  /**
   * The branch's own price override, staff only. `price` is the effective price
   * and equals `basePrice` when nothing is overridden, so it cannot answer
   * "is this branch setting its own price?" - an override that happens to match
   * the catalogue reads identically. A management screen needs the difference.
   */
  branchPrice?: number | null;
  /** Whether the branch is offering this product at all, staff only. */
  isAvailable?: boolean;
};

export type InventoryMovementRecord = {
  id: string;
  branchId: string;
  productId: string;
  productName: LocalizedText;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: InventoryMovementReason;
  note: string | null;
  orderId: string | null;
  actorId: string | null;
  createdAt: string;
};

export type LowStockItem = {
  branchId: string;
  productId: string;
  sku: string;
  name: LocalizedText;
  stockQuantity: number;
  lowStockThreshold: number;
  isAvailable: boolean;
};
