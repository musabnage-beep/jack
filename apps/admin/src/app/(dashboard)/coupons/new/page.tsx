import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardHeader } from '@jack/web-kit';
import { CouponForm } from '@/components/coupons/coupon-form';
import { createCoupon } from '../actions';
import { fetchBranches } from '@/lib/queries';

/**
 * Issuing a new coupon.
 *
 * The branch list includes retired branches: a coupon may be scoped to a branch
 * that is temporarily closed and due to reopen, and silently dropping it from
 * the list would make that impossible to express.
 */
export default async function NewCouponPage(): Promise<ReactNode> {
  const branches = await fetchBranches();

  return (
    <div className="space-y-lg">
      <header>
        <Link href="/coupons" className="text-sm text-text-secondary hover:underline">
          ← الكوبونات
        </Link>
        <h1 className="mt-xs text-xl font-bold text-text-primary">كوبون جديد</h1>
      </header>

      <Card as="section">
        <CardHeader
          title="شروط الكوبون"
          description="الرمز ونوع الخصم يُثبَّتان بعد الإنشاء ولا يمكن تغييرهما."
        />
        <CouponForm action={createCoupon} branches={branches} submitLabel="إنشاء الكوبون" />
      </Card>
    </div>
  );
}
