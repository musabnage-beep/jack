import 'server-only';

import type {
  BranchDetail,
  BranchFinanceReportDto,
  BranchStatsReport,
  BranchSummary,
  CashSettlementDto,
  CategoryNode,
  CodCollectionDto,
  CodCollectionStatus,
  CouponDto,
  CourierDto,
  InventoryMovementRecord,
  LowStockItem,
  OrderAction,
  OrderDto,
  OrderStatsDto,
  OrderStatus,
  OrderStatusEventDto,
  OrderTrackingDto,
  Paginated,
  PaymentStatus,
  ProductDetail,
  ProductListItem,
  UserDto,
  UserRole,
  UserStatus,
} from '@jack/contracts';

import { serverFetch } from './session';

/**
 * Every read the Admin Dashboard makes, in one place.
 *
 * Named after what a person wants to see rather than after the URL, so a route
 * change is one edit here instead of a hunt through the pages. Unlike the
 * Employee Dashboard, branch is an explicit filter here rather than something
 * the token implies - an admin has no branch of their own, and the API answers
 * across all of them unless told otherwise.
 */

export const PAGE_SIZE = 20;

/* --------------------------------- accounts -------------------------------- */

/**
 * `roles` is a set because the Employees screen is one roster of employees and
 * admins - an admin is a member of staff too - while the Customers screen is the
 * single role `customer`. The API takes the same comma-separated filter either
 * way, so both screens page correctly over one list.
 */
export function fetchUsers(query: {
  roles?: readonly UserRole[];
  status?: UserStatus;
  branchId?: string;
  search?: string;
  page?: number;
}): Promise<Paginated<UserDto>> {
  return serverFetch<Paginated<UserDto>>('/users', {
    query: {
      ...(query.roles === undefined ? {} : { role: query.roles.join(',') }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.search === undefined || query.search.length === 0 ? {} : { search: query.search }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchUser(id: string): Promise<UserDto> {
  return serverFetch<UserDto>(`/users/${id}`);
}

/* --------------------------------- branches -------------------------------- */

/** Every branch, retired ones included: an admin manages what customers cannot see. */
export function fetchBranches(): Promise<BranchSummary[]> {
  return serverFetch<BranchSummary[]>('/branches/manage');
}

export function fetchBranch(id: string): Promise<BranchDetail> {
  return serverFetch<BranchDetail>(`/branches/${id}`);
}

/**
 * Branch performance, aggregated in the database.
 *
 * Omitting `branchId` means every branch, which is the comparison an admin
 * actually wants and the reason this is one request rather than one per branch.
 * The API returns the per-branch rows *and* their totals, so the page never adds
 * up money in JavaScript.
 */
export function fetchBranchStats(
  query: { branchId?: string; from?: string; to?: string } = {},
): Promise<BranchStatsReport> {
  return serverFetch<BranchStatsReport>('/branches/stats', {
    query: {
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
    },
  });
}

/* -------------------------------- categories ------------------------------- */

/** The whole tree, hidden categories included: an admin edits what customers cannot see. */
export function fetchCategories(): Promise<CategoryNode[]> {
  return serverFetch<CategoryNode[]>('/categories/manage');
}

/* --------------------------------- products -------------------------------- */

/**
 * The branch is required, as it is for low stock and for the same reason.
 *
 * The catalogue is store-wide but price and stock are not: the same product can
 * cost differently and be out of stock at one branch while sitting on the shelf
 * at another. The staff endpoint therefore answers *for a branch*, and refuses
 * an admin who does not name one rather than inventing a default.
 */
export function fetchProducts(query: {
  branchId: string;
  search?: string;
  categoryId?: string;
  page?: number;
}): Promise<Paginated<ProductListItem>> {
  return serverFetch<Paginated<ProductListItem>>('/products/manage', {
    query: {
      branchId: query.branchId,
      ...(query.search === undefined || query.search.length === 0 ? {} : { search: query.search }),
      ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchProduct(id: string, branchId: string): Promise<ProductDetail> {
  return serverFetch<ProductDetail>(`/products/manage/${id}`, { query: { branchId } });
}

/* -------------------------------- inventory -------------------------------- */

/**
 * The branch is required, not optional.
 *
 * "What is running out" is only actionable per branch - a total across the store
 * would not tell anyone what to restock where - so the API refuses an admin who
 * does not name one, and this signature says so rather than letting the page
 * discover it as a 400.
 */
export function fetchLowStock(query: {
  branchId: string;
  page?: number;
}): Promise<Paginated<LowStockItem>> {
  return serverFetch<Paginated<LowStockItem>>('/inventory/low-stock', {
    query: { branchId: query.branchId, page: query.page ?? 1, limit: PAGE_SIZE },
  });
}

export function fetchMovements(query: {
  branchId?: string;
  productId?: string;
  page?: number;
}): Promise<Paginated<InventoryMovementRecord>> {
  return serverFetch<Paginated<InventoryMovementRecord>>('/inventory/movements', {
    query: {
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.productId === undefined ? {} : { productId: query.productId }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

/* ---------------------------------- orders --------------------------------- */

export function fetchOrders(query: {
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  branchId?: string;
  search?: string;
  page?: number;
}): Promise<Paginated<OrderDto>> {
  return serverFetch<Paginated<OrderDto>>('/orders/manage', {
    query: {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.paymentStatus === undefined ? {} : { paymentStatus: query.paymentStatus }),
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.search === undefined || query.search.length === 0 ? {} : { search: query.search }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchOrder(id: string): Promise<OrderDto> {
  return serverFetch<OrderDto>(`/orders/manage/${id}`);
}

export function fetchOrderHistory(id: string): Promise<OrderStatusEventDto[]> {
  return serverFetch<OrderStatusEventDto[]>(`/orders/manage/${id}/history`);
}

/**
 * What the server will actually permit next.
 *
 * The buttons come from the API rather than from a local reading of the state
 * machine, so a dashboard left open across a status change offers what is
 * possible now rather than what was possible when the tab was opened.
 */
export function fetchOrderActions(id: string): Promise<OrderAction[]> {
  return serverFetch<OrderAction[]>(`/orders/manage/${id}/actions`);
}

/**
 * Aggregates for the home screen and the reports page.
 *
 * The API sums this in SQL across the whole window. Adding up the order list
 * here would be wrong the moment the store passed one page of orders.
 */
export function fetchOrderStats(
  query: { branchId?: string; from?: string; to?: string } = {},
): Promise<OrderStatsDto> {
  return serverFetch<OrderStatsDto>('/orders/manage/stats', {
    query: {
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
    },
  });
}

/**
 * Where the driver is, once, so the panel has something to draw on first paint.
 *
 * The live updates arrive separately, over the event stream in
 * `orders/[id]/tracking/route.ts`. Both render from this same shape, which is
 * what lets the panel redraw rather than disappear when the stream is replaced.
 */
export function fetchOrderTracking(id: string): Promise<OrderTrackingDto> {
  return serverFetch<OrderTrackingDto>(`/orders/${id}/tracking`);
}

/* --------------------------------- couriers -------------------------------- */

/**
 * The two callers want different lists, so neither gets a silent default.
 *
 * Dispatch must only ever see couriers who can be dispatched: offering a
 * stood-down one is how an order gets assigned to somebody who is not working
 * today. The roster screen wants the opposite - it is where a stood-down courier
 * is stood back up, and they have to be listed to be reachable.
 */
export function fetchCouriers(
  branchId: string,
  options: { includeStoodDown?: boolean } = {},
): Promise<CourierDto[]> {
  return serverFetch<CourierDto[]>('/couriers', {
    query: {
      branchId,
      activeOnly: options.includeStoodDown === true ? 'false' : 'true',
    },
  });
}

export function fetchCourier(id: string): Promise<CourierDto> {
  return serverFetch<CourierDto>(`/couriers/${id}`);
}

/* --------------------------------- finance --------------------------------- */

/**
 * One branch's cash, per driver.
 *
 * `branchId` is required and not optional, which is the one way this differs
 * from the employee dashboard's version. An admin has no branch of their own,
 * so `resolveBranchId` on the API refuses a request that names none - and
 * outstanding cash is recoverable from a named person at a named branch, which
 * makes a store-wide total a figure nobody can act on.
 *
 * Every number comes aggregated from SQL. The outstanding total especially must
 * never be re-derived here from a page of collections: `limit` caps the page,
 * and a debt reported too small is the one error on this screen that reads as
 * good news.
 */
export function fetchCashReport(
  branchId: string,
  query: { from?: string; to?: string } = {},
): Promise<BranchFinanceReportDto> {
  return serverFetch<BranchFinanceReportDto>('/finance/report', {
    query: {
      branchId,
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
    },
  });
}

export function fetchCollections(
  branchId: string,
  query: {
    status?: CodCollectionStatus;
    courierId?: string;
    from?: string;
    page?: number;
  } = {},
): Promise<Paginated<CodCollectionDto>> {
  return serverFetch<Paginated<CodCollectionDto>>('/finance/collections', {
    query: {
      branchId,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchSettlements(
  branchId: string,
  query: { courierId?: string; from?: string; page?: number } = {},
): Promise<Paginated<CashSettlementDto>> {
  return serverFetch<Paginated<CashSettlementDto>>('/finance/settlements', {
    query: {
      branchId,
      ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

/* --------------------------------- coupons --------------------------------- */

export function fetchCoupons(query: {
  isActive?: 'true' | 'false';
  search?: string;
  page?: number;
}): Promise<Paginated<CouponDto>> {
  return serverFetch<Paginated<CouponDto>>('/coupons', {
    query: {
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(query.search === undefined || query.search.length === 0 ? {} : { search: query.search }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchCoupon(id: string): Promise<CouponDto> {
  return serverFetch<CouponDto>(`/coupons/${id}`);
}

/* --------------------------------- settings -------------------------------- */

export type SettingRecord = {
  key: string;
  value: unknown;
  description: string | null;
  isPublic: boolean;
};

export function fetchSettings(): Promise<SettingRecord[]> {
  return serverFetch<SettingRecord[]>('/settings/manage');
}
