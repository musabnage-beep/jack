import type { ReactNode } from 'react';
import type { BranchFinanceReportDto, CourierCashRowDto } from '@jack/contracts';

import { Card, CardHeader } from './card';
import { EmptyState } from './states';
import { Stat } from './stat';
import { dateTime, integer, money } from '../lib/format';

/**
 * A branch's money, for the person closing the day.
 *
 * The screen is built around one figure - `cashOutstanding` - and everything
 * else is there to stop it being misread. Money the business has earned, has
 * recorded, and does not yet have is the only number on a delivery operation's
 * books that goes quietly wrong, and it goes wrong one driver at a time, which
 * is why the table underneath is per driver rather than a total.
 *
 * `onlineRevenue` sits in the top row beside the cash so nobody reads the cash
 * figures as the day's takings. A card order was settled by the provider before
 * the driver touched the bag and appears in no collection row at all; a report
 * that showed only cash would make a good card day look like a bad one.
 *
 * `driverEarnings` is listed as what it is - a cost, not a share of the cash. It
 * is paid out of the business's money and has nothing to do with whether the
 * notes in a driver's pocket have been counted in yet.
 *
 * Settling is the caller's job, passed in as [settleAction]. This component is
 * rendered identically by both dashboards and must stay a read: an employee's
 * till and an admin's audit are the same figures, and a report that computed a
 * total one way here and another way there is an argument nobody can settle.
 */
export function CashReport({
  report,
  settleAction,
}: {
  report: BranchFinanceReportDto;
  /** Rendered in each driver's row. Given the driver, returns the control. */
  settleAction?: (courier: CourierCashRowDto) => ReactNode;
}): ReactNode {
  return (
    <div className="space-y-lg">
      <div className="grid gap-md sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="نقد لم يُسلَّم بعد"
          value={money(report.cashOutstanding)}
          hint="بحوزة المندوبين الآن"
          tone={report.cashOutstanding === 0 ? 'success' : 'warning'}
        />
        <Stat
          label="نقد مُسوّى"
          value={money(report.cashSettled)}
          hint={`من إجمالي ${money(report.cashCollected)} محصّل`}
          tone="success"
        />
        <Stat
          label="مدفوع إلكترونياً"
          value={money(report.onlineRevenue)}
          hint="سُدّد قبل التسليم، ولا يدخل في النقد"
        />
        <Stat
          label="قيمة الطلبات المسلَّمة"
          value={money(report.deliveredValue)}
          hint={`${integer(report.deliveredOrders)} طلب مسلَّم`}
          tone="primary"
        />
      </div>

      <Card as="section">
        <CardHeader
          title="النقد حسب المندوب"
          description="المبلغ غير المُسوّى هو ما يجب تحصيله من كل مندوب. مرتَّب بالأكبر أولاً."
        />

        {report.couriers.length === 0 ? (
          <EmptyState
            title="لا توجد حركة في هذه الفترة"
            description="ستظهر هنا مستحقات المندوبين والنقد المحصّل بعد أول تسليم."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {report.couriers.map((courier) => (
              <li
                key={courier.courierId}
                className="flex flex-wrap items-center justify-between gap-lg px-xl py-lg"
              >
                <div className="min-w-[160px]">
                  <p className="truncate text-sm font-semibold text-text-primary">
                    {courier.courierName}
                  </p>
                  <p className="truncate text-xs text-text-secondary">
                    {courier.lastSettledAt === null
                      ? 'لم يُسوِّ أي مبلغ بعد'
                      : `آخر تسوية ${dateTime(courier.lastSettledAt)}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-xl">
                  <Figure label="مسلَّم" value={integer(courier.deliveredOrders)} />
                  <Figure label="مستحقاته" value={money(courier.earnings)} />
                  <Figure label="نقد محصّل" value={money(courier.cashCollected)} />
                  <Figure
                    label="لم يُسلَّم"
                    value={money(courier.cashOutstanding)}
                    hint={
                      courier.outstandingCollections === 0
                        ? undefined
                        : `${integer(courier.outstandingCollections)} طلب`
                    }
                    tone={courier.cashOutstanding > 0 ? 'warning' : 'neutral'}
                  />
                  {settleAction?.(courier)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section">
        <CardHeader
          title="مستحقات المندوبين"
          description="تكلفة على الفرع، لا حصة من النقد المحصّل. محسوبة ومثبّتة وقت كل تسليم."
        />
        <div className="flex items-center justify-between px-xl py-lg">
          <p className="text-sm text-text-secondary">إجمالي الفترة</p>
          <p className="text-md font-bold text-text-primary">{money(report.driverEarnings)}</p>
        </div>
      </Card>
    </div>
  );
}

function Figure({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'neutral' | 'warning';
}): ReactNode {
  return (
    <div className="min-w-[96px] text-end">
      <p className="text-xs text-text-secondary">{label}</p>
      <p
        className={
          tone === 'warning'
            ? 'text-sm font-semibold text-warning'
            : 'text-sm font-semibold text-text-primary'
        }
      >
        {value}
      </p>
      {hint !== undefined && <p className="text-xs text-text-tertiary">{hint}</p>}
    </div>
  );
}
