import type { ReactNode } from 'react';
import { COD_COLLECTION_STATUSES, type CodCollectionStatus } from '@jack/contracts';

import {
  Card,
  CardHeader,
  CashReport,
  COD_COLLECTION_STATUS_LABELS,
  CollectionList,
  EmptyState,
  FilterTabs,
  Pagination,
  REPORT_RANGES,
  SettlementList,
  asReportRange,
  dateOnly,
  riyadhDayStart,
} from '@jack/web-kit';
import { SettleCourierForm } from '@/components/finance/settle-courier-form';
import { VoidCollectionForm } from '@/components/finance/void-collection-form';
import { enumParam, pageParam, param } from '@/lib/params';
import { fetchBranches, fetchCashReport, fetchCollections, fetchSettlements } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';
import type { SearchParams } from '@/lib/params';

/**
 * One branch's cash, chosen deliberately.
 *
 * Unlike the reports screen, there is no "كل الفروع" and the page renders
 * nothing at all until a branch is picked. Cash is owed by a named driver to a
 * named till, and a store-wide outstanding total is a number nobody can act on:
 * it tells an admin that money is missing without telling them whose counter to
 * ring. The API agrees - `resolveBranchId` refuses an admin who names no
 * branch - so the empty state here is the honest version of a 422.
 *
 * The window applies to the report and the lists but not to the settle button,
 * which settles everything a driver owes whenever they took it. An admin
 * looking at "اليوم" is still looking at all the notes in that driver's hand,
 * and a range-bounded settlement would leave last Thursday's money recorded as
 * outstanding against somebody who had handed it over.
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
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const range = asReportRange(param(params, 'range'));
  const from = riyadhDayStart(range.days);

  const branches = await fetchBranches();
  const requested = param(params, 'branchId');
  // The first branch rather than none, so a single-branch store never sees a
  // picker it has no choice in. An unrecognised id falls back the same way.
  const branch = branches.find((candidate) => candidate.id === requested) ?? branches[0];

  const branchTabs: readonly FilterTab[] = branches.map((candidate) => ({
    value: candidate.id,
    label: candidate.name.ar,
  }));

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">النقد والتسويات</h1>
        <p className="text-sm text-text-secondary">
          {branch === undefined ? 'لا فروع' : branch.name.ar} · من {dateOnly(from)} حتى الآن، بتوقيت
          الرياض
        </p>
      </header>

      <FilterTabs
        basePath="/finance"
        name="range"
        tabs={REPORT_RANGES.map((reportRange) => ({
          value: reportRange.key,
          label: reportRange.label,
        }))}
        current={range.key}
        keep={{ branchId: branch?.id }}
        label="الفترة"
      />

      {branches.length > 1 && (
        <FilterTabs
          basePath="/finance"
          name="branchId"
          tabs={branchTabs}
          current={branch?.id}
          keep={{ range: range.key }}
          label="الفرع"
        />
      )}

      {branch === undefined ? (
        <Card as="section">
          <EmptyState
            title="لا توجد فروع"
            description="النقد يُحصّل في فرع ويُسلَّم إلى صندوقه. أضف فرعاً أولاً."
          />
        </Card>
      ) : (
        <BranchFinance branchId={branch.id} from={from} params={params} />
      )}
    </div>
  );
}

/**
 * Split out so the three requests are only issued once a branch exists, and so
 * they are issued together: the per-driver totals above and the rows below are
 * read as one answer, and a report fetched before a collection list that was
 * fetched after a settlement would disagree with itself on screen.
 */
async function BranchFinance({
  branchId,
  from,
  params,
}: {
  branchId: string;
  from: string;
  params: SearchParams;
}): Promise<ReactNode> {
  const range = asReportRange(param(params, 'range'));
  const status = asStatus(params);
  const page = pageParam(params);

  const [report, collections, settlements] = await Promise.all([
    fetchCashReport(branchId, { from }),
    fetchCollections(branchId, { ...(status === undefined ? {} : { status }), from, page }),
    fetchSettlements(branchId, { from }),
  ]);

  const links = { range: range.key, branchId, status: statusParam(status) };

  return (
    <>
      <CashReport
        report={report}
        settleAction={(courier) => (
          <SettleCourierForm
            branchId={branchId}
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
            keep={{ range: range.key, branchId }}
            label="تصفية حسب حالة التحصيل"
          />
        </div>

        <CollectionList
          collections={collections.items}
          voidAction={(collection) =>
            // Offered only where it can do anything. A settled row's money is in
            // the till and a voided one is already written off; both would fail
            // at the API, and a button that cannot work is a button that teaches
            // people to ignore refusals.
            collection.status === 'collected' ? (
              <VoidCollectionForm
                collectionId={collection.id}
                orderNumber={collection.orderNumber}
              />
            ) : null
          }
        />

        <Pagination
          basePath="/finance"
          params={links}
          page={collections.page}
          totalPages={collections.totalPages}
          total={collections.total}
        />
      </Card>

      <Card as="section">
        <CardHeader title="التسويات" description="كل مبلغ استُلم من مندوب، ومن استلمه." />
        <SettlementList settlements={settlements.items} />
      </Card>
    </>
  );
}

/**
 * The default is "بحوزة المندوب", and `all` is how someone asks for everything.
 *
 * An absent parameter cannot mean "all" here the way it does on the order
 * board: this list is read to find money that has not arrived, and months of
 * settled rows would bury the handful that have not. The unfiltered view has to
 * be asked for by name.
 */
function asStatus(params: SearchParams): CodCollectionStatus | undefined {
  const raw = param(params, 'status');
  if (raw === undefined) return 'collected';
  if (raw === 'all') return undefined;
  return enumParam(params, 'status', COD_COLLECTION_STATUSES) ?? 'collected';
}

/** The tab that is lit, and the value links carry forward. */
function statusParam(status: CodCollectionStatus | undefined): string {
  return status ?? 'all';
}
