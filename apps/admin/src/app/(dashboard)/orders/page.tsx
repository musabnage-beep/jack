import type { ReactNode } from 'react';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  type OrderStatus,
  type PaymentStatus,
} from '@jack/contracts';

import {
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  ORDER_STATUS_LABELS,
  OrderRow,
  PAYMENT_STATUS_LABELS,
  Pagination,
  SearchForm,
  integer,
} from '@jack/web-kit';
import type { FilterTab } from '@jack/web-kit';
import { enumParam, pageParam, param } from '@/lib/params';
import { fetchBranches, fetchOrders } from '@/lib/queries';
import type { SearchParams } from '@/lib/params';

/**
 * Every branch's orders on one board.
 *
 * Unlike the products and inventory screens, branch is a filter here and not a
 * requirement: the API answers across the whole store for an admin, and "how
 * many orders are stuck in preparing right now" is a question about the store,
 * not about one shop.
 *
 * Payment is filtered separately from status because they come apart: a
 * delivered order can still be unpaid, and that pair is exactly what somebody
 * chasing money needs to isolate.
 */

/** The statuses worth a tab. The rest are reachable through the "الكل" list. */
const TABBED_STATUSES: readonly OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'delivery_requested',
  'courier_assigned',
  'out_for_delivery',
  'delivered',
];

const STATUS_TABS: readonly FilterTab[] = [
  { value: null, label: 'الكل' },
  ...TABBED_STATUSES.map((status) => ({ value: status, label: ORDER_STATUS_LABELS[status] })),
];

const PAYMENT_TABS: readonly FilterTab[] = [
  { value: null, label: 'كل حالات الدفع' },
  ...PAYMENT_STATUSES.map((status) => ({ value: status, label: PAYMENT_STATUS_LABELS[status] })),
];

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const status = enumParam<OrderStatus>(params, 'status', ORDER_STATUSES);
  const paymentStatus = enumParam<PaymentStatus>(params, 'paymentStatus', PAYMENT_STATUSES);
  const search = param(params, 'search');
  const page = pageParam(params);

  const branches = await fetchBranches();
  const requestedBranch = param(params, 'branchId');
  const branchId = branches.some((branch) => branch.id === requestedBranch)
    ? requestedBranch
    : undefined;

  const orders = await fetchOrders({
    ...(status === undefined ? {} : { status }),
    ...(paymentStatus === undefined ? {} : { paymentStatus }),
    ...(branchId === undefined ? {} : { branchId }),
    ...(search === undefined ? {} : { search }),
    page,
  });

  // Rows name their branch only while more than one is in view; once a branch is
  // chosen the label is on every row and tells the reader nothing.
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name.ar]));

  const branchTabs: readonly FilterTab[] = [
    { value: null, label: 'كل الفروع' },
    ...branches.map((branch) => ({ value: branch.id, label: branch.name.ar })),
  ];

  const kept = { status, paymentStatus, search, branchId };

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">الطلبات</h1>
        <p className="text-sm text-text-secondary">
          طلبات كل الفروع ومراحل تجهيزها وحالة الدفع فيها.
        </p>
      </header>

      <FilterTabs
        basePath="/orders"
        name="status"
        tabs={STATUS_TABS}
        current={status}
        keep={{ paymentStatus, search, branchId }}
        label="تصفية حسب الحالة"
      />

      <FilterTabs
        basePath="/orders"
        name="branchId"
        tabs={branchTabs}
        current={branchId}
        keep={{ status, paymentStatus, search }}
        label="تصفية حسب الفرع"
      />

      <FilterTabs
        basePath="/orders"
        name="paymentStatus"
        tabs={PAYMENT_TABS}
        current={paymentStatus}
        keep={{ status, search, branchId }}
        label="تصفية حسب حالة الدفع"
      />

      <SearchForm
        action="/orders"
        placeholder="ابحث برقم الطلب"
        defaultValue={search}
        hidden={{ status, paymentStatus, branchId }}
      />

      <Card as="section">
        <CardHeader title="قائمة الطلبات" description={`${integer(orders.total)} طلب.`} />

        {orders.items.length === 0 ? (
          <EmptyState
            title={search === undefined ? 'لا توجد طلبات مطابقة' : 'لا نتائج للبحث'}
            description={
              search === undefined
                ? 'جرّب تغيير الحالة أو الفرع.'
                : 'جرّب رقم طلب آخر، أو امسح البحث لعرض كل الطلبات.'
            }
          />
        ) : (
          <ul>
            {orders.items.map((order) => (
              <OrderRow
                key={order.id}
                order={order}
                {...(branchId === undefined
                  ? { branchLabel: branchNames.get(order.branchId) ?? '—' }
                  : {})}
              />
            ))}
          </ul>
        )}

        <Pagination
          basePath="/orders"
          params={kept}
          page={orders.page}
          totalPages={orders.totalPages}
          total={orders.total}
        />
      </Card>
    </div>
  );
}
