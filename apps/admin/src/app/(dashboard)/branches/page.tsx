import Link from 'next/link';
import type { ReactNode } from 'react';

import { Badge, Card, CardHeader, EmptyState, integer, money } from '@jack/web-kit';
import { fetchBranches } from '@/lib/queries';

/**
 * Every branch, working or retired.
 *
 * Deliberately unpaged: a grocery chain has branches in the tens, and an admin
 * comparing delivery fees across them wants the whole set on one screen rather
 * than a filter over it. The retired ones stay visible because they still own
 * past orders and can be brought back.
 */
export default async function BranchesPage(): Promise<ReactNode> {
  const branches = await fetchBranches();
  const active = branches.filter((branch) => branch.isActive).length;

  return (
    <div className="space-y-lg">
      <header className="flex flex-wrap items-start justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary">الفروع</h1>
          <p className="text-sm text-text-secondary">
            {integer(active)} فرع عامل من {integer(branches.length)}.
          </p>
        </div>

        <Link
          href="/branches/new"
          className="rounded-md bg-primary px-lg py-md text-sm font-semibold text-on-primary hover:bg-primary-hover"
        >
          فرع جديد
        </Link>
      </header>

      <Card as="section">
        <CardHeader
          title="قائمة الفروع"
          description="رسوم التوصيل وأقل قيمة طلب هنا هي ما يُحاسب به العميل فعلياً."
        />

        {branches.length === 0 ? (
          <EmptyState
            title="لا توجد فروع"
            description="أضف فرعاً وفعّله حتى يتمكن العملاء من الطلب."
            action={
              <Link
                href="/branches/new"
                className="text-sm font-semibold text-primary hover:underline"
              >
                فرع جديد
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-divider">
            {branches.map((branch) => (
              <li key={branch.id}>
                <Link
                  href={`/branches/${branch.id}`}
                  className="flex flex-wrap items-start justify-between gap-lg px-xl py-lg hover:bg-surface-muted"
                >
                  <div className="min-w-0 space-y-xxs">
                    <div className="flex items-center gap-sm">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {branch.name.ar}
                      </p>
                      <Badge tone={branch.isActive ? 'success' : 'neutral'}>
                        {branch.isActive ? 'عامل' : 'متوقف'}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-text-secondary">
                      {branch.city.ar} · {branch.address.ar}
                    </p>
                    <p className="text-xs text-text-tertiary" dir="ltr">
                      {branch.code} · {branch.phone}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-xl">
                    <Figure label="رسوم التوصيل" value={money(branch.deliveryFee)} />
                    <Figure
                      label="توصيل مجاني من"
                      value={
                        branch.freeDeliveryThreshold === null
                          ? '—'
                          : money(branch.freeDeliveryThreshold)
                      }
                    />
                    <Figure label="أقل طلب" value={money(branch.minimumOrderAmount)} />
                    <Figure
                      label="النطاق"
                      value={`${integer(branch.deliveryRadiusMeters / 1000)} كم`}
                    />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="text-end">
      <p className="text-xs text-text-secondary">{label}</p>
      <p className="text-sm font-semibold text-text-primary">{value}</p>
    </div>
  );
}
