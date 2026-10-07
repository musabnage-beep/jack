import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  OrderStatsReport,
  REPORT_RANGES,
  asReportRange,
  dateOnly,
  integer,
  money,
  riyadhDayStart,
} from '@jack/web-kit';
import { param } from '@/lib/params';
import { fetchBranchStats, fetchBranches, fetchOrderStats } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';
import type { SearchParams } from '@/lib/params';

/**
 * The store's report.
 *
 * Branch is a filter here and not a requirement, unlike products and inventory:
 * the stats endpoint aggregates across every branch for an admin unless told
 * otherwise, and "how did the store do" is the question this screen exists to
 * answer first.
 *
 * The comparison table underneath is what turns a flat total into a place to
 * look. Each row is its own API aggregate rather than a client-side split of the
 * total: the orders endpoint pages, and a summed page is not a total.
 *
 * Both choices live in the URL so that a figure can be sent to someone exactly
 * as it was read.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const selected = asReportRange(param(params, 'range'));
  const from = riyadhDayStart(selected.days);

  const branches = await fetchBranches();
  const requested = param(params, 'branchId');
  const branch = branches.find((candidate) => candidate.id === requested);

  const branchTabs: readonly FilterTab[] = [
    { value: null, label: 'كل الفروع' },
    ...branches.map((candidate) => ({ value: candidate.id, label: candidate.name.ar })),
  ];

  const stats = await fetchOrderStats({
    from,
    ...(branch === undefined ? {} : { branchId: branch.id }),
  });

  /*
   * Only worth drawing when there is more than one branch in view: a comparison
   * of one branch against itself is a row that says what the figures above
   * already said.
   *
   * One request for every branch, not one request per branch. `/branches/stats`
   * groups in the database and returns a row each, so adding the tenth branch
   * costs the same round trip as the second - and no page of orders is ever sent
   * here to be summed, which would be a sum of a page rather than a total.
   */
  const perBranch =
    branch === undefined && branches.length > 1 ? (await fetchBranchStats({ from })).branches : [];

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">التقارير</h1>
        <p className="text-sm text-text-secondary">
          {branch === undefined ? 'كل الفروع' : branch.name.ar} · من {dateOnly(from)} حتى الآن،
          بتوقيت الرياض
        </p>
      </header>

      <FilterTabs
        basePath="/reports"
        name="range"
        tabs={REPORT_RANGES.map((range) => ({ value: range.key, label: range.label }))}
        current={selected.key}
        keep={{ branchId: branch?.id }}
        label="الفترة"
      />

      <FilterTabs
        basePath="/reports"
        name="branchId"
        tabs={branchTabs}
        current={branch?.id}
        keep={{ range: selected.key }}
        label="الفرع"
      />

      <OrderStatsReport stats={stats} />

      {perBranch.length > 0 && (
        <Card as="section">
          <CardHeader
            title="مقارنة الفروع"
            description="نفس الفترة، كل فرع على حدة. المبيعات من الطلبات المسلَّمة فقط."
            action={
              <Link href="/branches" className="text-sm font-semibold text-primary hover:underline">
                إدارة الفروع
              </Link>
            }
          />

          {perBranch.every((row) => row.orderCount === 0) ? (
            <EmptyState
              title="لا توجد طلبات في هذه الفترة"
              description="جرّب فترة أطول من الأزرار أعلاه."
            />
          ) : (
            <ul className="divide-y divide-divider">
              {[...perBranch]
                .sort((a, b) => b.revenue - a.revenue)
                .map((row) => (
                  <li
                    key={row.branchId}
                    className="flex flex-wrap items-center justify-between gap-lg px-xl py-lg"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/reports?range=${selected.key}&branchId=${row.branchId}`}
                        className="truncate text-sm font-semibold text-text-primary hover:underline"
                      >
                        {row.name.ar}
                      </Link>
                      <p className="truncate text-xs text-text-secondary">
                        {row.code}
                        {row.isActive ? '' : ' · متوقف'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-xl">
                      <Figure label="الطلبات" value={integer(row.orderCount)} />
                      <Figure label="مسلَّم" value={integer(row.deliveredOrderCount)} />
                      <Figure label="المبيعات" value={money(row.revenue)} />
                      <Figure label="متوسط الطلب" value={money(row.averageOrderValue)} />
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      )}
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
