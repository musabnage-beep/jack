import type { ReactNode } from 'react';
import { COD_COLLECTION_STATUSES, type CodCollectionStatus } from '@jack/contracts';

import {
  Card,
  CardHeader,
  CashReport,
  COD_COLLECTION_STATUS_LABELS,
  CollectionList,
  FilterTabs,
  Pagination,
  REPORT_RANGES,
  SettlementList,
  asReportRange,
  dateOnly,
  riyadhDayStart,
} from '@jack/web-kit';
import { SettleCourierForm } from '@/components/finance/settle-courier-form';
import { fetchCashReport, fetchCollections, fetchSettlements } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';

/**
 * The till.
 *
 * The screen is ordered the way the job is done: what each driver still owes
 * first, because that is the only part anyone can act on today; then the
 * collection rows, which is where you look when a driver's total and their
 * envelope disagree; then the counts already performed, which is the record you
 * reach for tomorrow when somebody asks who took the money.
 *
 * `status` defaults to `collected` rather than to "all". Opening this page on
 * every collection ever taken buries the handful that are outstanding under
 * months of settled rows, and outstanding cash is the whole reason to open it.
 *
 * There is no branch picker, and no `branchId` leaves this file. An employee
 * belongs to one branch and the API reads it off their token, so the figures
 * are their branch's or the request fails - the URL offers nothing to tamper
 * with.
 *
 * The window applies to the report and the lists, but not to the settle button:
 * that settles everything a driver owes whenever they took it. A cashier
 * looking at "اليوم" is still counting all the notes in the driver's hand, and
 * a range-bounded settlement would leave last Thursday's money recorded as
 * outstanding against somebody who had already handed it over.
 */

const STATUS_TABS: readonly FilterTab[] = [
  ...COD_COLLECTION_STATUSES.map((status) => ({
    value: status,
    label: COD_COLLECTION_STATUS_LABELS[status],
  })),
  { value: 'all', label: 'الكل' },
];

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const range = asReportRange(params['range']);
  const from = riyadhDayStart(range.days);
  const status = asStatus(params['status']);
  const page = asPage(params['page']);

  const [report, collections, settlements] = await Promise.all([
    fetchCashReport({ from }),
    fetchCollections({ ...(status === undefined ? {} : { status }), from, page }),
    fetchSettlements({ from }),
  ]);

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">النقد والتسويات</h1>
        <p className="text-sm text-text-secondary">من {dateOnly(from)} حتى الآن، بتوقيت الرياض</p>
      </header>

      <FilterTabs
        basePath="/finance"
        name="range"
        tabs={REPORT_RANGES.map((reportRange) => ({
          value: reportRange.key,
          label: reportRange.label,
        }))}
        current={range.key}
        keep={{ status: statusParam(status) }}
        label="الفترة"
      />

      <CashReport
        report={report}
        settleAction={(courier) => (
          <SettleCourierForm
            courierId={courier.courierId}
            courierName={courier.courierName}
            outstanding={courier.cashOutstanding}
          />
        )}
      />

      <Card as="section">
        <CardHeader
          title="تحصيلات النقد"
          description="كل طلب دفع نقداً عند الباب، ومن يحمل نقده الآن."
        />

        <div className="px-xl pb-md">
          <FilterTabs
            basePath="/finance"
            name="status"
            tabs={STATUS_TABS}
            current={statusParam(status)}
            keep={{ range: range.key }}
            label="تصفية حسب حالة التحصيل"
          />
        </div>

        <CollectionList collections={collections.items} />

        <Pagination
          basePath="/finance"
          params={{ range: range.key, status: statusParam(status) }}
          page={collections.page}
          totalPages={collections.totalPages}
          total={collections.total}
        />
      </Card>

      <Card as="section">
        <CardHeader title="التسويات" description="كل مبلغ استُلم من مندوب، ومن استلمه." />
        <SettlementList settlements={settlements.items} />
      </Card>
    </div>
  );
}

/**
 * The default is "بحوزة المندوب", and `all` is how someone asks for everything.
 *
 * An absent parameter cannot mean "all" here the way it does on the order
 * board: this list is read to find money that has not arrived, so the unfiltered
 * view is the one that has to be asked for by name.
 */
function asStatus(value: string | string[] | undefined): CodCollectionStatus | undefined {
  if (typeof value !== 'string') return 'collected';
  if (value === 'all') return undefined;
  return (COD_COLLECTION_STATUSES as readonly string[]).includes(value)
    ? (value as CodCollectionStatus)
    : 'collected';
}

/** The tab that is lit, and the value links carry forward. */
function statusParam(status: CodCollectionStatus | undefined): string {
  return status ?? 'all';
}

function asPage(value: string | string[] | undefined): number {
  if (typeof value !== 'string') return 1;
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}
