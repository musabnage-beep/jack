import type { ReactNode } from 'react';
import { ORDER_STATUSES, type OrderStatsDto } from '@jack/contracts';

import { Card, CardHeader } from './card';
import { EmptyState } from './states';
import { Stat } from './stat';
import { ORDER_STATUS_LABELS } from '../lib/labels';
import { integer, money } from '../lib/format';

/**
 * The figures for one window, however that window was chosen.
 *
 * Shared by both dashboards on purpose. An employee reading their branch's day
 * and an admin reading the same branch's day are looking at the same aggregate
 * from the same endpoint, and a completion rate that was computed one way here
 * and another way there is an argument nobody can settle.
 *
 * Choosing the window - and, for an admin, the branch - is the caller's job.
 * That is the only thing that differs between the two reports, so it is the only
 * thing left outside.
 *
 * Every number is aggregated by the API across the whole window. Nothing is
 * summed from a page of orders: `limit` caps at 100, so a client-side total
 * would quietly under-report the moment a branch had a busy day. Revenue means
 * delivered orders - a cancelled order is not money, and a report that counted
 * it would be one the branch could not reconcile against.
 */
export function OrderStatsReport({ stats }: { stats: OrderStatsDto }): ReactNode {
  // Stated as a share of the window's orders rather than "of sales": an order
  // delivered today was not necessarily placed today.
  const completionRate =
    stats.totalOrders === 0 ? 0 : Math.round((stats.deliveredOrders * 100) / stats.totalOrders);

  return (
    <div className="space-y-lg">
      <div className="grid gap-md sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="إجمالي الطلبات" value={integer(stats.totalOrders)} />
        <Stat
          label="المبيعات"
          value={money(stats.revenue)}
          hint="الطلبات المسلَّمة فقط"
          tone="primary"
        />
        <Stat
          label="متوسط قيمة الطلب"
          value={money(stats.averageOrderValue)}
          hint={`${integer(stats.deliveredOrders)} طلب مسلَّم`}
        />
        <Stat
          label="نسبة الإتمام"
          value={`${integer(completionRate)}%`}
          hint={`${integer(stats.cancelledOrders)} ملغي · ${integer(stats.openOrders)} قيد التنفيذ`}
          tone={completionRate >= 90 ? 'success' : 'neutral'}
        />
      </div>

      <div className="grid gap-lg lg:grid-cols-2">
        <Card as="section">
          <CardHeader
            title="تفاصيل المبالغ"
            description="مأخوذة من الطلبات المسلَّمة في هذه الفترة."
          />
          <dl className="divide-y divide-divider">
            <MoneyRow label="ضريبة القيمة المضافة المحصّلة" value={stats.vatCollected} />
            <MoneyRow label="رسوم التوصيل" value={stats.deliveryFees} />
            <MoneyRow label="قيمة الخصومات" value={stats.discountGiven} />
          </dl>
        </Card>

        <Card as="section">
          <CardHeader title="الطلبات حسب الحالة" description="كل طلبات الفترة، لا المسلَّمة فقط." />
          <dl className="divide-y divide-divider">
            {ORDER_STATUSES.filter((status) => stats.statusCounts[status] > 0).map((status) => (
              <div key={status} className="flex items-center justify-between px-xl py-md">
                <dt className="text-sm text-text-secondary">{ORDER_STATUS_LABELS[status]}</dt>
                <dd className="text-sm font-semibold text-text-primary">
                  {integer(stats.statusCounts[status])}
                </dd>
              </div>
            ))}
          </dl>
          {stats.totalOrders === 0 && (
            <EmptyState
              title="لا توجد طلبات في هذه الفترة"
              description="جرّب فترة أطول من الأزرار أعلاه."
            />
          )}
        </Card>
      </div>

      <Card as="section">
        <CardHeader
          title="الأكثر مبيعاً"
          description="حسب قيمة المبيعات في الطلبات المسلَّمة. الأسماء كما كانت وقت البيع."
        />
        {stats.topProducts.length === 0 ? (
          <EmptyState
            title="لا توجد مبيعات مسجّلة"
            description="ستظهر الأصناف هنا بعد تسليم أول طلب في هذه الفترة."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {stats.topProducts.map((product, index) => (
              <li key={product.productId} className="flex items-center gap-md px-xl py-md">
                <span className="w-[24px] text-sm font-bold text-text-tertiary">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-text-primary">
                  {/*
                    The name is a snapshot taken from the order line, so a renamed
                    product still reads as it was sold. An empty one means the line
                    outlived its catalogue entry.
                  */}
                  {product.name.length > 0 ? product.name : 'صنف محذوف'}
                </span>
                <span className="text-xs text-text-secondary">
                  {integer(product.quantity)} وحدة
                </span>
                <span className="min-w-[110px] text-end text-sm font-semibold text-text-primary">
                  {money(product.revenue)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function MoneyRow({ label, value }: { label: string; value: number }): ReactNode {
  return (
    <div className="flex items-center justify-between px-xl py-md">
      <dt className="text-sm text-text-secondary">{label}</dt>
      <dd className="text-sm font-semibold text-text-primary">{money(value)}</dd>
    </div>
  );
}
