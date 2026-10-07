import Link from 'next/link';
import type { ReactNode } from 'react';

import { Badge, Card, CardHeader, rethrowAsNotFound } from '@jack/web-kit';
import { CourierDelete } from '@/components/couriers/courier-delete';
import { CourierForm } from '@/components/couriers/courier-form';
import { updateCourier } from '../actions';
import { fetchBranch, fetchCourier } from '@/lib/queries';

/**
 * One courier.
 *
 * The branch is named but not editable: the update schema omits it, so that
 * moving someone between branches cannot quietly rewrite which branch's
 * deliveries they are recorded against. Retire the row here and add them at the
 * other branch instead.
 */
export default async function CourierPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const courier = await fetchCourier(id).catch(rethrowAsNotFound);
  // A retired branch still owns its couriers, so a failure here is not a reason
  // to fail the page: the id is enough to render, the name is only a courtesy.
  const branch = await fetchBranch(courier.branchId).catch(() => null);

  return (
    <div className="space-y-lg">
      <header>
        <Link
          href={`/couriers?branchId=${courier.branchId}`}
          className="text-sm text-text-secondary hover:underline"
        >
          ← مندوبو التوصيل
        </Link>
        <div className="mt-xs flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{courier.name}</h1>
          <Badge tone={courier.isActive ? 'success' : 'neutral'}>
            {courier.isActive ? 'متاح' : 'موقوف'}
          </Badge>
        </div>
      </header>

      <Card as="section">
        <CardHeader
          title="بيانات المندوب"
          description="الفرع ثابت بعد الإضافة، حتى لا تتغيّر نسبة التوصيلات السابقة إلى فرع آخر."
        />
        <CourierForm
          action={updateCourier}
          branchId={courier.branchId}
          branchLabel={branch?.name.ar ?? 'فرع غير معروف'}
          courier={courier}
          submitLabel="حفظ التعديلات"
        />
      </Card>

      <Card as="section">
        <CardHeader title="حذف المندوب" description="لا يُحذف من الطلبات التي حملها." />
        <CourierDelete id={courier.id} />
      </Card>
    </div>
  );
}
