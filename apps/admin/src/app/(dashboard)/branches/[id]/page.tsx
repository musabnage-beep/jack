import Link from 'next/link';
import type { ReactNode } from 'react';

import { Badge, Card, CardHeader, Stat, integer, money, rethrowAsNotFound } from '@jack/web-kit';
import { BranchForm } from '@/components/branches/branch-form';
import { BranchRetire } from '@/components/branches/branch-retire';
import { updateBranch } from '../actions';
import { fetchBranch, fetchBranchStats } from '@/lib/queries';

/**
 * One branch.
 *
 * `isOpenNow` is read from the API rather than derived from the hours below it,
 * because the store's clock is Asia/Riyadh and the admin's browser may not be.
 *
 * The figures cover the branch's whole life rather than a window, because this
 * is the screen where a branch is judged worth keeping, deactivating or
 * restaffing - and a deactivated branch shown over the last thirty days would
 * read as one that had never traded. `/reports` is where a period is chosen.
 */
export default async function BranchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const [branch, report] = await Promise.all([
    fetchBranch(id).catch(rethrowAsNotFound),
    fetchBranchStats({ branchId: id }).catch(rethrowAsNotFound),
  ]);
  const stats = report.totals;

  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <Link href="/branches" className="text-sm font-semibold text-primary hover:underline">
          ← الفروع
        </Link>
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{branch.name.ar}</h1>
          <Badge tone={branch.isActive ? 'success' : 'neutral'}>
            {branch.isActive ? 'عامل' : 'متوقف'}
          </Badge>
          <Badge tone={branch.isOpenNow ? 'success' : 'warning'}>
            {branch.isOpenNow ? 'مفتوح الآن' : 'مغلق الآن'}
          </Badge>
        </div>
        <p className="text-xs text-text-tertiary" dir="ltr">
          {branch.code}
        </p>
      </header>

      <section className="grid gap-md sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="الطلبات"
          value={integer(stats.orderCount)}
          hint={`${integer(stats.deliveredOrderCount)} مسلَّم · ${integer(stats.cancelledOrderCount)} ملغى`}
        />
        <Stat
          label="المبيعات"
          value={money(stats.revenue)}
          hint={`متوسط الطلب ${money(stats.averageOrderValue)}`}
        />
        <Stat
          label="طلبات مفتوحة"
          value={integer(stats.openOrderCount)}
          tone={stats.openOrderCount > 0 ? 'primary' : 'neutral'}
          hint="لم تُسلَّم ولم تُلغَ بعد"
          href={`/orders?branchId=${branch.id}`}
        />
        <Stat
          label="أصناف تحت الحد"
          value={integer(stats.lowStockCount)}
          tone={stats.lowStockCount > 0 ? 'warning' : 'neutral'}
          hint={`${integer(stats.staffCount)} موظف في الفرع`}
          href={`/inventory?branchId=${branch.id}`}
        />
      </section>

      <BranchForm action={updateBranch} branch={branch} />

      <Card as="section">
        <CardHeader
          title="حذف الفرع"
          description="الطلبات السابقة تبقى مرتبطة بهذا الفرع. إذا كان التوقف مؤقتاً فاستخدم مفتاح التشغيل بالأعلى بدلاً من الحذف."
        />
        <BranchRetire id={branch.id} />
      </Card>
    </div>
  );
}
