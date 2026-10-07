import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  Pagination,
  SearchForm,
  dateOnly,
  integer,
  money,
} from '@jack/web-kit';
import { couponState, discountLabel } from '@/lib/coupons';
import { enumParam, pageParam, param } from '@/lib/params';
import { fetchCoupons } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';
import type { SearchParams } from '@/lib/params';

/**
 * Every coupon the store has issued.
 *
 * The tabs filter on `isActive`, which is the only flag the API indexes, but the
 * badge on each row says something more useful: whether the code would work if a
 * customer typed it this minute. A coupon can be perfectly active and three
 * weeks expired, and those two look identical until someone reads the dates.
 *
 * Usage is shown against its limit because it is the number that ends a
 * campaign without anyone touching it.
 */
const STATUS_TABS: readonly FilterTab[] = [
  { value: null, label: 'الكل' },
  { value: 'true', label: 'مفعّل' },
  { value: 'false', label: 'موقوف' },
];

export default async function CouponsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const search = param(params, 'search');
  const isActive = enumParam(params, 'isActive', ['true', 'false'] as const);
  const page = pageParam(params);

  const result = await fetchCoupons({
    ...(isActive === undefined ? {} : { isActive }),
    ...(search === undefined ? {} : { search }),
    page,
  });

  return (
    <div className="space-y-lg">
      <header className="flex flex-wrap items-start justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary">الكوبونات</h1>
          <p className="text-sm text-text-secondary">
            الخصم يُحتسب في الخادم عند الطلب؛ ما هنا هو شروط الكوبون فقط.
          </p>
        </div>

        <Link
          href="/coupons/new"
          className="rounded-md bg-primary px-lg py-md text-sm font-semibold text-on-primary hover:bg-primary-hover"
        >
          كوبون جديد
        </Link>
      </header>

      <FilterTabs
        basePath="/coupons"
        name="isActive"
        tabs={STATUS_TABS}
        current={isActive}
        keep={{ search }}
        label="تصفية بالحالة"
      />

      <SearchForm
        action="/coupons"
        defaultValue={search}
        placeholder="ابحث برمز الكوبون"
        hidden={{ isActive }}
      />

      <Card as="section">
        <CardHeader title="قائمة الكوبونات" description={`${integer(result.total)} كوبون.`} />

        {result.items.length === 0 ? (
          <EmptyState
            title="لا توجد كوبونات مطابقة"
            description="أنشئ كوبوناً، أو غيّر كلمة البحث والحالة."
            action={
              <Link
                href="/coupons/new"
                className="text-sm font-semibold text-primary hover:underline"
              >
                كوبون جديد
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-divider">
            {result.items.map((coupon) => {
              const state = couponState(coupon);

              return (
                <li key={coupon.id}>
                  <Link
                    href={`/coupons/${coupon.id}`}
                    className="flex flex-wrap items-start justify-between gap-lg px-xl py-lg hover:bg-surface-muted"
                  >
                    <div className="min-w-0 space-y-xxs">
                      <div className="flex items-center gap-sm">
                        <p className="truncate text-sm font-semibold text-text-primary" dir="ltr">
                          {coupon.code}
                        </p>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </div>
                      <p className="text-xs text-text-secondary">
                        خصم {discountLabel(coupon)}
                        {coupon.minOrderAmount > 0 &&
                          ` · لطلبات من ${money(coupon.minOrderAmount)}`}
                        {coupon.branchIds.length === 0
                          ? ' · كل الفروع'
                          : ` · ${integer(coupon.branchIds.length)} فرع`}
                      </p>
                      <p className="text-xs text-text-tertiary">
                        {dateOnly(coupon.startsAt)} — {dateOnly(coupon.endsAt)}
                      </p>
                    </div>

                    <div className="text-end">
                      <p className="text-xs text-text-secondary">الاستخدام</p>
                      <p className="text-sm font-semibold text-text-primary">
                        {integer(coupon.currentUsage)}
                        {coupon.usageLimit === null
                          ? ' / بلا حد'
                          : ` / ${integer(coupon.usageLimit)}`}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <Pagination
          basePath="/coupons"
          params={{ search, isActive }}
          page={result.page}
          totalPages={result.totalPages}
          total={result.total}
        />
      </Card>
    </div>
  );
}
