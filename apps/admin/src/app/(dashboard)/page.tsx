import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  Stat,
  integer,
  money,
  riyadhDayStart,
} from '@jack/web-kit';
import { fetchBranches, fetchOrderStats } from '@/lib/queries';

/**
 * The store's home screen.
 *
 * An admin opens this to answer "is the whole store healthy today", so every
 * figure is across all branches, and the branch table underneath is what turns
 * a bad total into a specific place to look. The per-branch numbers are separate
 * API aggregates rather than a client-side split of the total, because the list
 * endpoint pages and a summed page is not a total.
 */
export default async function HomePage(): Promise<ReactNode> {
  const since = riyadhDayStart();

  const [stats, branches] = await Promise.all([fetchOrderStats({ from: since }), fetchBranches()]);

  const active = branches.filter((branch) => branch.isActive);

  // One request per branch, issued together. The store has a handful of
  // branches, not thousands, so this stays well inside a single render.
  const perBranch = await Promise.all(
    active.map(async (branch) => ({
      branch,
      stats: await fetchOrderStats({ branchId: branch.id, from: since }),
    })),
  );

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">الرئيسية</h1>
        <p className="text-sm text-text-secondary">ملخص اليوم في كل الفروع</p>
      </header>

      <div className="grid gap-md sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="طلبات اليوم"
          value={integer(stats.totalOrders)}
          hint="كل الحالات"
          href="/orders"
        />
        <Stat
          label="قيد التنفيذ"
          value={integer(stats.openOrders)}
          hint="لم تُسلَّم ولم تُلغَ بعد"
          href="/orders"
          tone={stats.openOrders > 0 ? 'warning' : 'neutral'}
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

      <div className="grid gap-md sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="متوسط قيمة الطلب" value={money(stats.averageOrderValue)} />
        <Stat label="ضريبة القيمة المضافة" value={money(stats.vatCollected)} hint="محصّلة اليوم" />
        <Stat label="رسوم التوصيل" value={money(stats.deliveryFees)} />
        <Stat label="الخصومات" value={money(stats.discountGiven)} hint="كوبونات وعروض" />
      </div>

      <Card as="section">
        <CardHeader
          title="الفروع"
          description="أداء اليوم لكل فرع عامل."
          action={
            <Link href="/branches" className="text-sm font-semibold text-primary hover:underline">
              إدارة الفروع
            </Link>
          }
        />

        {perBranch.length === 0 ? (
          <EmptyState
            title="لا توجد فروع عاملة"
            description="أضف فرعاً وفعّله حتى يتمكن العملاء من الطلب."
            action={
              <Link href="/branches" className="text-sm font-semibold text-primary hover:underline">
                إدارة الفروع
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-divider">
            {perBranch.map(({ branch, stats: branchStats }) => (
              <li
                key={branch.id}
                className="flex flex-wrap items-center justify-between gap-md px-xl py-lg"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-text-primary">
                    {branch.name.ar}
                  </p>
                  <p className="truncate text-xs text-text-secondary">
                    {branch.city.ar} · {branch.code}
                  </p>
                </div>

                <div className="flex items-center gap-xl">
                  <div className="text-end">
                    <p className="text-xs text-text-secondary">قيد التنفيذ</p>
                    <p className="text-sm font-semibold text-text-primary">
                      {integer(branchStats.openOrders)}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-xs text-text-secondary">مسلَّم</p>
                    <p className="text-sm font-semibold text-text-primary">
                      {integer(branchStats.deliveredOrders)}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-xs text-text-secondary">المبيعات</p>
                    <p className="text-sm font-semibold text-text-primary">
                      {money(branchStats.revenue)}
                    </p>
                  </div>
                  {branchStats.openOrders > 0 && <Badge tone="info">نشط</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
