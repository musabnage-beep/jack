import 'server-only';

import type {
  BranchDetail,
  BranchFinanceReportDto,
  BranchStatsReport,
  CashSettlementDto,
  CategoryNode,
  CodCollectionDto,
  CodCollectionStatus,
  CourierDto,
  DeliveryIssueDto,
  DeliveryIssueStatus,
  InventoryMovementRecord,
  LowStockItem,
  OrderAction,
  OrderDto,
  OrderStatsDto,
  OrderStatus,
  OrderStatusEventDto,
  OrderTrackingDto,
  Paginated,
  ProductDetail,
  ProductListItem,
  UserDto,
} from '@jack/contracts';

import { serverFetch } from './session';

/**
 * Every read the dashboard makes, in one place.
 *
 * Named after what a person wants to see rather than after the URL, so a route
 * change is one edit here instead of a hunt through the pages. Branch scope is
 * never passed from the client: the API resolves an employee's branch from their
 * token, so a request that omits it cannot reach the wrong shelf.
 */

export const PAGE_SIZE = 20;

export function fetchOrders(query: {
  status?: OrderStatus;
  search?: string;
  page?: number;
}): Promise<Paginated<OrderDto>> {
  return serverFetch<Paginated<OrderDto>>('/orders/manage', {
    query: {
      ...(query.status === undefined ? {} : { status: query.status }),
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
 * here would be wrong the moment a branch passed one page of orders.
 */
export function fetchOrderStats(
  query: { from?: string; to?: string } = {},
): Promise<OrderStatsDto> {
  return serverFetch<OrderStatsDto>('/orders/manage/stats', {
    query: {
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
    },
  });
}

export function fetchCouriers(): Promise<CourierDto[]> {
  return serverFetch<CourierDto[]>('/couriers');
}

/* ------------------------------- the drivers ------------------------------ */

/**
 * What the drivers are reporting, oldest first.
 *
 * Oldest first is the API's ordering and the right one for a queue: a report
 * that has sat unread for forty minutes is the one somebody is still standing
 * next to, and a newest-first list buries it under every report filed since.
 *
 * No `branchId` is sent. The API merges the caller's own scope over the query,
 * so an employee asking about another branch is answered with their own - which
 * means this screen cannot be pointed at somebody else's drivers by editing a
 * URL, and does not need to defend itself against one.
 */
export function fetchDeliveryIssues(
  query: { status?: DeliveryIssueStatus; orderId?: string; page?: number } = {},
): Promise<Paginated<DeliveryIssueDto>> {
  return serverFetch<Paginated<DeliveryIssueDto>>('/delivery-issues', {
    query: {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.orderId === undefined ? {} : { orderId: query.orderId }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

/* -------------------------------- the money ------------------------------- */

/**
 * The branch's cash, per driver.
 *
 * No `branchId` is sent and there is no parameter for one. An employee has
 * exactly one branch and the API reads it off their token, so this screen cannot
 * be pointed at another branch's till by editing a URL.
 *
 * Every figure is aggregated in SQL. The outstanding total in particular must
 * never be computed here from a page of collections: `limit` caps the page, and
 * an under-reported debt is the one error on this screen that looks like good
 * news.
 */
export function fetchCashReport(
  query: { from?: string; to?: string } = {},
): Promise<BranchFinanceReportDto> {
  return serverFetch<BranchFinanceReportDto>('/finance/report', {
    query: {
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
    },
  });
}

export function fetchCollections(query: {
  status?: CodCollectionStatus;
  courierId?: string;
  from?: string;
  page?: number;
}): Promise<Paginated<CodCollectionDto>> {
  return serverFetch<Paginated<CodCollectionDto>>('/finance/collections', {
    query: {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchSettlements(
  query: { courierId?: string; from?: string; page?: number } = {},
): Promise<Paginated<CashSettlementDto>> {
  return serverFetch<Paginated<CashSettlementDto>>('/finance/settlements', {
    query: {
      ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
      ...(query.from === undefined ? {} : { from: query.from }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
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

/* ------------------------------ the branch ------------------------------ */

export function fetchBranch(id: string): Promise<BranchDetail> {
  return serverFetch<BranchDetail>(`/branches/${id}`);
}

/**
 * The branch's own figures, counted in the database.
 *
 * The id is passed because a branch manager may legitimately ask for it, and is
 * checked against their own branch server-side; sending someone else's returns a
 * BRANCH_SCOPE_VIOLATION rather than someone else's numbers.
 */
export function fetchBranchStats(branchId: string): Promise<BranchStatsReport> {
  return serverFetch<BranchStatsReport>('/branches/stats', { query: { branchId } });
}

/**
 * Who works here.
 *
 * No `branchId` is sent: `/users` scopes a branch manager to their own roster
 * from the session, and a manager asking for another branch's staff would only
 * narrow their own list, never widen it.
 */
export function fetchBranchStaff(query: { page?: number } = {}): Promise<Paginated<UserDto>> {
  return serverFetch<Paginated<UserDto>>('/users', {
    query: { page: query.page ?? 1, limit: PAGE_SIZE },
  });
}

export function fetchStaffProducts(query: {
  search?: string;
  categoryId?: string;
  page?: number;
}): Promise<Paginated<ProductListItem>> {
  return serverFetch<Paginated<ProductListItem>>('/products/manage', {
    query: {
      ...(query.search === undefined || query.search.length === 0 ? {} : { search: query.search }),
      ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}

export function fetchStaffProduct(id: string): Promise<ProductDetail> {
  return serverFetch<ProductDetail>(`/products/manage/${id}`);
}

/** The full tree, hidden categories included: staff manage what customers cannot see. */
export function fetchCategories(): Promise<CategoryNode[]> {
  return serverFetch<CategoryNode[]>('/categories/manage');
}

export function fetchLowStock(query: { page?: number } = {}): Promise<Paginated<LowStockItem>> {
  return serverFetch<Paginated<LowStockItem>>('/inventory/low-stock', {
    query: { page: query.page ?? 1, limit: PAGE_SIZE },
  });
}

export function fetchMovements(query: {
  productId?: string;
  page?: number;
}): Promise<Paginated<InventoryMovementRecord>> {
  return serverFetch<Paginated<InventoryMovementRecord>>('/inventory/movements', {
    query: {
      ...(query.productId === undefined ? {} : { productId: query.productId }),
      page: query.page ?? 1,
      limit: PAGE_SIZE,
    },
  });
}
