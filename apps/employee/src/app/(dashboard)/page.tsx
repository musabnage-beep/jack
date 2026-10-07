import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardHeader } from '@jack/web-kit';
import { EmptyState } from '@jack/web-kit';
import { OrderRow } from '@jack/web-kit';
import { Stat } from '@jack/web-kit';
import { fetchLowStock, fetchOrderStats, fetchOrders } from '@/lib/queries';
import { integer, money, riyadhDayStart } from '@jack/web-kit';

/**
 * The shift's home screen.
 *
 * Built around the two questions an employee opens the dashboard to answer:
 * what needs me right now, and how is today going. The waiting queue therefore
 * comes first and in full, and the day's numbers sit above it as context rather
 * than as the point of the page.
 *
 * Every figure is the API's own aggregate over the Riyadh day. Nothing is summed
 * from the rows below, which would only ever count the first page of them.
 */
export default async function HomePage(): Promise<ReactNode> {
  const since = riyadhDayStart();

  const [stats, waiting, lowStock] = await Promise.all([
    fetchOrderStats({ from: since }),
    fetchOrders({ status: 'pending' }),
    fetchLowStock(),
  ]);

  const inFlight =
    stats.statusCounts.confirmed +
    stats.statusCounts.preparing +
    stats.statusCounts.ready +
    stats.statusCounts.delivery_requested +
    stats.statusCounts.courier_assigned +
    stats.statusCounts.picked_up +
    stats.statusCounts.out_for_delivery;

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">الرئيسية</h1>
        <p className="text-sm text-text-secondary">ملخص اليوم في فرعك</p>
      </header>

      <div className="grid gap-md sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="بانتظار القبول"
          value={integer(stats.statusCounts.pending)}
          hint="طلبات لم يبدأ العمل عليها بعد"
          href="/orders?status=pending"
          tone={stats.statusCounts.pending > 0 ? 'warning' : 'neutral'}
        />
        <Stat
          label="قيد التنفيذ"
          value={integer(inFlight)}
          hint="من القبول حتى التسليم"
          href="/orders"
        />
        <Stat
          label="تم تسليمه اليوم"
          value={integer(stats.deliveredOrders)}
          href="/orders?status=delivered"
          tone="success"
        />
        <Stat
          label="مبيعات اليوم"
          value={money(stats.revenue)}
          hint="الطلبات المسلَّمة فقط"
          href="/reports"
          tone="primary"
        />
      </div>

      {lowStock.total > 0 && (
        <Card as="section">
          <CardHeader
            title="أصناف قاربت على النفاد"
            description={`${integer(lowStock.total)} صنف عند حد إعادة الطلب أو أقل.`}
            action={
              <Link
                href="/inventory"
                className="text-sm font-semibold text-primary hover:underline"
              >
                إدارة المخزون
              </Link>
            }
          />
        </Card>
      )}

      <Card as="section">
        <CardHeader
          title="طلبات تنتظر القبول"
          description="الأحدث أولاً. كل دقيقة هنا يشعر بها العميل."
          action={
            <Link href="/orders" className="text-sm font-semibold text-primary hover:underline">
              كل الطلبات
            </Link>
          }
        />

        {waiting.items.length === 0 ? (
          <EmptyState
            title="لا توجد طلبات تنتظر"
            description="تم قبول كل الطلبات الواردة. ستظهر الطلبات الجديدة هنا فور وصولها."
          />
        ) : (
          <ul>
            {waiting.items.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
