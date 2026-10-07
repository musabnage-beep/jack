import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  VEHICLE_TYPE_LABELS,
  integer,
} from '@jack/web-kit';
import { CourierForm } from '@/components/couriers/courier-form';
import { createCourier } from './actions';
import { fetchCouriers } from '@/lib/queries';
import { resolveBranchScope } from '@/lib/branch-scope';
import type { SearchParams } from '@/lib/params';

/**
 * The delivery roster, one branch at a time.
 *
 * Couriers belong to a branch: the employee assigning a delivery is offered the
 * people who can actually reach that branch's counter, and the API refuses an
 * admin who does not name one. The pills at the top are that choice.
 *
 * A courier is a name, a phone number and a vehicle, recorded so that
 * "خرج للتوصيل" on an order says who took it. Most of them are exactly that and
 * nothing more - an external company's rider has no account and needs none.
 *
 * Some of them are drivers. Granting a login is an admin's decision made on this
 * page, and it turns the same row into someone who can sign in to the Driver App
 * and report their own deliveries. The same row, deliberately: a delivery
 * recorded before the account existed still names who carried it.
 *
 * Stood-down couriers are listed, greyed. They are the ones an admin comes here
 * to stand back up.
 */
export default async function CouriersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const { branch, tabs } = await resolveBranchScope(params);

  if (branch === null) {
    return (
      <div className="space-y-lg">
        <header>
          <h1 className="text-xl font-bold text-text-primary">مندوبو التوصيل</h1>
        </header>
        <Card as="section">
          <EmptyState
            title="لا يوجد فرع عامل"
            description="المندوب يتبع فرعاً بعينه، فلا يمكن إضافة مندوب قبل تشغيل فرع واحد على الأقل."
          />
        </Card>
      </div>
    );
  }

  const couriers = await fetchCouriers(branch.id, { includeStoodDown: true });
  const available = couriers.filter((courier) => courier.isActive).length;

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">مندوبو التوصيل</h1>
        <p className="text-sm text-text-secondary">
          {integer(available)} متاح من {integer(couriers.length)} في {branch.name.ar}. المتجر هو من
          يوصّل؛ هذه أسماء تُسجَّل على الطلب فقط.
        </p>
      </header>

      <FilterTabs
        basePath="/couriers"
        name="branchId"
        tabs={tabs}
        current={branch.id}
        label="اختيار الفرع"
      />

      <Card as="section">
        <CardHeader
          title="مندوب جديد"
          description="بدون حساب ولا كلمة مرور. لا يوجد تطبيق للمندوب في هذا النظام."
        />
        <CourierForm
          action={createCourier}
          branchId={branch.id}
          branchLabel={branch.name.ar}
          submitLabel="إضافة المندوب"
        />
      </Card>

      <Card as="section">
        <CardHeader title="القائمة" description="من يظهر للموظف عند تعيين مندوب على طلب." />

        {couriers.length === 0 ? (
          <EmptyState
            title="لا يوجد مندوبون في هذا الفرع"
            description="أضف مندوباً حتى يتمكن الموظف من تسجيل من استلم الطلب."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {couriers.map((courier) => (
              <li key={courier.id}>
                <Link
                  href={`/couriers/${courier.id}`}
                  className="flex flex-wrap items-start justify-between gap-lg px-xl py-lg hover:bg-surface-muted"
                >
                  <div className="min-w-0 space-y-xxs">
                    <div className="flex items-center gap-sm">
                      <p
                        className={
                          courier.isActive
                            ? 'truncate text-sm font-semibold text-text-primary'
                            : 'truncate text-sm font-semibold text-text-tertiary'
                        }
                      >
                        {courier.name}
                      </p>
                      <Badge tone={courier.isActive ? 'success' : 'neutral'}>
                        {courier.isActive ? 'متاح' : 'موقوف'}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-text-secondary" dir="ltr">
                      {courier.phone}
                    </p>
                  </div>

                  <div className="text-end">
                    <p className="text-xs text-text-secondary">{courier.provider}</p>
                    <p className="text-sm font-semibold text-text-primary">
                      {VEHICLE_TYPE_LABELS[courier.vehicleType]}
                      {courier.plateNumber !== null && ` · ${courier.plateNumber}`}
                    </p>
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
