import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  DISCOUNT_TYPE_LABELS,
  dateTime,
  integer,
  money,
  rethrowAsNotFound,
} from '@jack/web-kit';
import { CouponDelete } from '@/components/coupons/coupon-delete';
import { CouponForm } from '@/components/coupons/coupon-form';
import { couponState, discountLabel } from '@/lib/coupons';
import { updateCoupon } from '../actions';
import { fetchBranches, fetchCoupon } from '@/lib/queries';

/**
 * One coupon.
 *
 * The summary above the form states the coupon in the units a customer would
 * experience it in, because the form states it in the units it is typed in, and
 * the two are worth reading against each other before saving. It also carries
 * the redemption count, which is the one number on this page nobody can edit -
 * it is written by orders, not by admins.
 */
export default async function CouponPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const coupon = await fetchCoupon(id).catch(rethrowAsNotFound);
  const branches = await fetchBranches();

  const state = couponState(coupon);
  const scope =
    coupon.branchIds.length === 0
      ? 'كل الفروع'
      : branches
          .filter((branch) => coupon.branchIds.includes(branch.id))
          .map((branch) => branch.name.ar)
          .join('، ');

  return (
    <div className="space-y-lg">
      <header>
        <Link href="/coupons" className="text-sm text-text-secondary hover:underline">
          ← الكوبونات
        </Link>
        <div className="mt-xs flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary" dir="ltr">
            {coupon.code}
          </h1>
          <Badge tone={state.tone}>{state.label}</Badge>
        </div>
      </header>

      <Card as="section">
        <CardHeader
          title="ملخّص"
          description="ما يراه العميل فعلياً عند تطبيق الرمز. الخادم يعيد التحقق من كل شرط عند الطلب."
        />
        <dl className="grid gap-lg p-xl sm:grid-cols-2 lg:grid-cols-3">
          <Detail label="نوع الخصم" value={DISCOUNT_TYPE_LABELS[coupon.discountType]} />
          <Detail label="قيمة الخصم" value={discountLabel(coupon)} />
          <Detail
            label="أقصى خصم"
            value={coupon.maxDiscountAmount === null ? 'بلا سقف' : money(coupon.maxDiscountAmount)}
          />
          <Detail
            label="أقل قيمة طلب"
            value={coupon.minOrderAmount === 0 ? 'أي سلة' : money(coupon.minOrderAmount)}
          />
          <Detail label="يبدأ" value={dateTime(coupon.startsAt)} />
          <Detail label="ينتهي" value={dateTime(coupon.endsAt)} />
          <Detail
            label="الاستخدام"
            value={`${integer(coupon.currentUsage)}${
              coupon.usageLimit === null ? ' (بلا حد)' : ` / ${integer(coupon.usageLimit)}`
            }`}
          />
          <Detail label="لكل عميل" value={`${integer(coupon.perUserLimit)} مرة`} />
          <Detail label="الفروع" value={scope} />
        </dl>
      </Card>

      <Card as="section">
        <CardHeader
          title="تعديل الكوبون"
          description="الرمز ونوع الخصم ثابتان. لتغييرهما، أوقف هذا الكوبون وأصدر غيره."
        />
        <CouponForm
          action={updateCoupon}
          branches={branches}
          coupon={coupon}
          submitLabel="حفظ التعديلات"
        />
      </Card>

      <Card as="section">
        <CardHeader title="حذف الكوبون" description="لا يُحذف من الطلبات التي استُخدم فيها." />
        <CouponDelete id={coupon.id} />
      </Card>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div>
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="text-sm font-semibold text-text-primary">{value}</dd>
    </div>
  );
}
