import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  Stat,
  USER_ROLE_LABELS,
  USER_STATUS_LABELS,
  USER_STATUS_TONE,
  dateOnly,
  integer,
  money,
  relativeTime,
} from '@jack/web-kit';
import { BranchSettingsForm } from '@/components/branch/branch-settings-form';
import { updateBranchSettings } from './actions';
import { currentUser } from '@/lib/session';
import { fetchBranch, fetchBranchStaff, fetchBranchStats } from '@/lib/queries';

/**
 * The branch manager's screen: their branch's numbers, settings and roster.
 *
 * It is one screen in the one dashboard rather than a second dashboard. Nothing
 * on it is branch-specific code - the branch is read from the session and every
 * request underneath is scoped by the API from that same session, so the tenth
 * branch gets this screen by existing, not by being deployed.
 *
 * Hidden from an employee, who has no business with the branch's settings or its
 * staff list, and from an admin, who has no branch of their own and manages every
 * branch from the Admin Dashboard instead. `notFound` rather than a redirect,
 * because for both of them this page genuinely is not there - and the API would
 * refuse the requests underneath it regardless of what this check did.
 */
export default async function BranchPage(): Promise<ReactNode> {
  const user = await currentUser();
  if (user.role !== 'branch_manager' || user.branchId === null) notFound();

  const [branch, report, staff] = await Promise.all([
    fetchBranch(user.branchId),
    fetchBranchStats(user.branchId),
    fetchBranchStaff(),
  ]);
  const stats = report.totals;

  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{branch.name.ar}</h1>
          <Badge tone={branch.isActive ? 'success' : 'neutral'}>
            {branch.isActive ? 'عامل' : 'متوقف'}
          </Badge>
          <Badge tone={branch.isOpenNow ? 'success' : 'warning'}>
            {branch.isOpenNow ? 'مفتوح الآن' : 'مغلق الآن'}
          </Badge>
        </div>
        <p className="text-sm text-text-secondary">
          {branch.city.ar} · {branch.address.ar}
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
          href="/orders"
        />
        <Stat
          label="أصناف تحت الحد"
          value={integer(stats.lowStockCount)}
          tone={stats.lowStockCount > 0 ? 'warning' : 'neutral'}
          hint="حسب حد التنبيه لكل صنف"
          href="/inventory"
        />
      </section>

      <BranchSettingsForm action={updateBranchSettings} branch={branch} />

      <Card as="section">
        <CardHeader
          title="فريق الفرع"
          description={`${integer(staff.total)} حساب. إنشاء الحسابات وتعديلها يتم من لوحة المشرف.`}
        />

        {staff.items.length === 0 ? (
          <EmptyState
            title="لا توجد حسابات في هذا الفرع"
            description="اطلب من المشرف إضافة موظفين إلى الفرع."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {staff.items.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-start justify-between gap-md px-xl py-lg"
              >
                <div className="min-w-0 space-y-xxs">
                  <div className="flex items-center gap-sm">
                    <p className="truncate text-sm font-semibold text-text-primary">
                      {member.fullName}
                    </p>
                    <Badge tone="neutral">{USER_ROLE_LABELS[member.role]}</Badge>
                    <Badge tone={USER_STATUS_TONE[member.status]}>
                      {USER_STATUS_LABELS[member.status]}
                    </Badge>
                  </div>
                  <p className="truncate text-xs text-text-secondary" dir="ltr">
                    {member.email ?? member.phone ?? '—'}
                  </p>
                </div>

                <p className="text-xs text-text-tertiary">
                  انضم {dateOnly(member.createdAt)}
                  {member.lastLoginAt !== null && ` · آخر دخول ${relativeTime(member.lastLoginAt)}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
