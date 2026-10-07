import type { ReactNode } from 'react';
import { ORDER_STATUSES, type OrderStatus } from '@jack/contracts';

import { Card } from '@jack/web-kit';
import { EmptyState } from '@jack/web-kit';
import { FilterTabs } from '@jack/web-kit';
import { OrderRow } from '@jack/web-kit';
import { Pagination } from '@jack/web-kit';
import { SearchForm } from '@jack/web-kit';
import { fetchOrders } from '@/lib/queries';
import { ORDER_STATUS_LABELS } from '@jack/web-kit';
import type { FilterTab } from '@jack/web-kit';

/**
 * The order board.
 *
 * Filter and search live in the URL rather than in component state, which is
 * what lets a shift hand over by sending a link, and lets the back button mean
 * what it says. Nothing here is cached: an order queue rendered from a snapshot
 * is a queue someone will work twice.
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

const TABS: readonly FilterTab[] = [
  { value: null, label: 'الكل' },
  ...TABBED_STATUSES.map((status) => ({ value: status, label: ORDER_STATUS_LABELS[status] })),
];

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const status = asStatus(params['status']);
  const search = typeof params['search'] === 'string' ? params['search'] : undefined;
  const page = asPage(params['page']);

  const orders = await fetchOrders({
    ...(status === undefined ? {} : { status }),
    ...(search === undefined ? {} : { search }),
    page,
  });

  return (
    <div className="space-y-lg">
      <header className="flex flex-wrap items-end justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary">الطلبات</h1>
          <p className="text-sm text-text-secondary">طلبات فرعك ومراحل تجهيزها وتوصيلها</p>
        </div>
      </header>

      <FilterTabs
        basePath="/orders"
        name="status"
        tabs={TABS}
        current={status}
        keep={{ search }}
        label="تصفية حسب الحالة"
      />

      <SearchForm
        action="/orders"
        placeholder="ابحث برقم الطلب"
        defaultValue={search}
        hidden={{ status }}
      />

      <Card as="section">
        {orders.items.length === 0 ? (
          <EmptyState
            title={search === undefined ? 'لا توجد طلبات في هذه الحالة' : 'لا نتائج للبحث'}
            description={
              search === undefined
                ? 'ستظهر الطلبات الجديدة هنا فور وصولها.'
                : 'جرّب رقم طلب آخر، أو امسح البحث لعرض كل الطلبات.'
            }
          />
        ) : (
          <ul>
            {orders.items.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
          </ul>
        )}

        <Pagination
          basePath="/orders"
          params={{ status, search }}
          page={orders.page}
          totalPages={orders.totalPages}
          total={orders.total}
        />
      </Card>
    </div>
  );
}

function asStatus(value: string | string[] | undefined): OrderStatus | undefined {
  if (typeof value !== 'string') return undefined;
  // A hand-edited query string is not a reason to send the API a 422.
  return (ORDER_STATUSES as readonly string[]).includes(value) ? (value as OrderStatus) : undefined;
}

function asPage(value: string | string[] | undefined): number {
  if (typeof value !== 'string') return 1;
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}
