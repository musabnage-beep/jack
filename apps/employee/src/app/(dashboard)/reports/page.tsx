import type { ReactNode } from 'react';

import {
  FilterTabs,
  OrderStatsReport,
  REPORT_RANGES,
  asReportRange,
  dateOnly,
  riyadhDayStart,
} from '@jack/web-kit';
import { fetchOrderStats } from '@/lib/queries';

/**
 * The branch's report.
 *
 * There is no branch picker: an employee belongs to exactly one branch and the
 * token says which, so the API answers for theirs and no other. That is the only
 * difference from the admin's version of this screen, and it is the API that
 * decides it rather than anything rendered here.
 *
 * The window is a query parameter rather than component state, so a manager can
 * send someone the exact figures they are looking at.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const selected = asReportRange(params['range']);
  const from = riyadhDayStart(selected.days);

  const stats = await fetchOrderStats({ from });

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">التقارير</h1>
        <p className="text-sm text-text-secondary">من {dateOnly(from)} حتى الآن، بتوقيت الرياض</p>
      </header>

      <FilterTabs
        basePath="/reports"
        name="range"
        tabs={REPORT_RANGES.map((range) => ({ value: range.key, label: range.label }))}
        current={selected.key}
        label="الفترة"
      />

      <OrderStatsReport stats={stats} />
    </div>
  );
}
