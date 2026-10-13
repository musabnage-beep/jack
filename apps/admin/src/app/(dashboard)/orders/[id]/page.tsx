import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  DeliveryProof,
  DriverTracking,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONE,
  OrderActions,
  OrderTimeline,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  dateTime,
  money,
  rethrowAsNotFound,
} from '@jack/web-kit';
import { isTrackingActive } from '@jack/contracts';
import { mapsBrowserKey } from '@jack/web-kit/server';
import { runOrderAction } from '../actions';
import {
  fetchBranch,
  fetchCouriers,
  fetchOrder,
  fetchOrderActions,
  fetchOrderHistory,
  fetchOrderTracking,
} from '@/lib/queries';

/**
 * One order, and everything needed to act on it without leaving the page.
 *
 * An admin sees the same board an employee does, plus the thing an employee has
 * no use for: which branch this belongs to. The available actions still come
 * from the API's reading of the state machine - being an admin widens which
 * orders you may touch, not which transitions exist.
 *
 * The courier list is fetched after the order because it is the order that says
 * which branch's couriers are relevant; a full list would offer someone who
 * cannot take the delivery.
 */
export default async function OrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const [order, history, actions] = await Promise.all([
    fetchOrder(id),
    fetchOrderHistory(id),
    fetchOrderActions(id),
  ]).catch(rethrowAsNotFound);

  const [branch, couriers, tracking] = await Promise.all([
    fetchBranch(order.branchId).catch(() => null),
    // Couriers are only needed for one action, and their absence is a message
    // the dispatch form can render - not a reason to fail the whole page.
    fetchCouriers(order.branchId).catch(() => []),
    // Asked for only once the status says there is a delivery in progress, so
    // the page does not go looking for a driver on an order still being picked.
    isTrackingActive(order.status) ? fetchOrderTracking(id).catch(() => null) : null,
  ]);

  const address = order.deliveryAddress;

  return (
    <div className="space-y-lg">
      <div>
        <Link href="/orders" className="text-sm font-semibold text-primary hover:underline">
          ← الطلبات
        </Link>
      </div>

      <header className="flex flex-wrap items-center justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary" dir="ltr">
            {order.orderNumber}
          </h1>
          <p className="text-sm text-text-secondary">
            {dateTime(order.placedAt)}
            {branch !== null && ` · ${branch.name.ar}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-sm">
          <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Badge>
          <Badge tone={order.paymentStatus === 'paid' ? 'success' : 'neutral'}>
            {PAYMENT_STATUS_LABELS[order.paymentStatus]} ·{' '}
            {PAYMENT_METHOD_LABELS[order.paymentMethod]}
          </Badge>
        </div>
      </header>

      {order.cancellationReason !== null && (
        <Card as="section">
          <CardHeader title="سبب الإلغاء" />
          <p className="px-xl pb-xl text-sm text-text-primary">{order.cancellationReason}</p>
        </Card>
      )}

      <Card as="section">
        <CardHeader title="الإجراء التالي" description="ما يسمح به الخادم على هذا الطلب الآن." />
        <div className="p-xl">
          <OrderActions
            action={runOrderAction}
            orderId={order.id}
            actions={actions}
            couriers={couriers}
          />
        </div>
      </Card>

      <div className="grid gap-lg lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="الأصناف" description="بأسعار وقت الشراء، لا بأسعار اليوم." />
          <ul>
            {order.items.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-md border-b border-divider px-xl py-md last:border-b-0"
              >
                <span className="min-w-[44px] rounded-md bg-primary-surface px-sm py-xxs text-center text-sm font-bold text-on-primary-surface">
                  {item.quantity}×
                </span>
                <div className="min-w-0 flex-1">
                  {/* The snapshot taken at checkout, not the live catalogue: a
                      renamed product must not rewrite what was sold. */}
                  <p className="truncate text-sm font-medium text-text-primary">
                    {item.productNameAr}
                  </p>
                  <p className="text-xs text-text-secondary" dir="ltr">
                    {item.sku} · {money(item.unitPrice)}
                  </p>
                </div>
                <p className="text-sm font-semibold text-text-primary">{money(item.lineTotal)}</p>
              </li>
            ))}
          </ul>

          <dl className="space-y-sm px-xl py-lg text-sm">
            <Line label="المجموع الفرعي" value={money(order.totals.subtotal)} />
            {order.totals.discount > 0 && (
              <Line
                label={`الخصم${order.couponCode === null ? '' : ` (${order.couponCode})`}`}
                value={`− ${money(order.totals.discount)}`}
              />
            )}
            <Line label="رسوم التوصيل" value={money(order.totals.deliveryFee)} />
            <Line
              label={`ضريبة القيمة المضافة (${order.totals.vatBasisPoints / 100}%)`}
              value={money(order.totals.vatAmount)}
            />
            <div className="flex justify-between border-t border-divider pt-sm text-md font-bold text-text-primary">
              <dt>الإجمالي</dt>
              <dd>{money(order.totals.total)}</dd>
            </div>
          </dl>
        </Card>

        <div className="space-y-lg">
          <Card>
            <CardHeader title={order.fulfillmentType === 'pickup' ? 'الاستلام' : 'التوصيل'} />
            <div className="space-y-xs px-xl py-lg text-sm">
              {order.fulfillmentType === 'pickup' ? (
                <p className="text-text-secondary">يستلم العميل الطلب من الفرع.</p>
              ) : address === null ? (
                // The API returns null unless the snapshot is complete, rather
                // than reporting a partial address as latitude 0.
                <p className="text-text-secondary">لا يوجد عنوان مسجّل على هذا الطلب.</p>
              ) : (
                <>
                  <p className="font-semibold text-text-primary">{address.recipientName}</p>
                  <p dir="ltr" className="text-text-secondary">
                    {address.recipientPhone}
                  </p>
                  <p className="text-text-primary">
                    {address.city} · {address.district}
                  </p>
                  <p className="text-text-secondary">
                    {address.street}
                    {address.buildingNo === null ? '' : ` · مبنى ${address.buildingNo}`}
                    {address.apartmentNo === null ? '' : ` · شقة ${address.apartmentNo}`}
                  </p>
                  {address.notes !== null && address.notes.length > 0 && (
                    <p className="rounded-md bg-surface-muted px-md py-sm text-text-primary">
                      {address.notes}
                    </p>
                  )}
                </>
              )}

              {order.notes !== null && order.notes.length > 0 && (
                <p className="rounded-md bg-warning-surface px-md py-sm text-warning">
                  ملاحظة العميل: {order.notes}
                </p>
              )}
            </div>
          </Card>

          {/* The snapshot as well as the status. The status says the window
              should be open; the snapshot says the server agrees it still is,
              which it will not once a delivery has been finished or handed to
              someone else. */}
          {tracking !== null && tracking.isTracking && (
            <Card>
              <CardHeader title="موقع المندوب" description="مباشر من تطبيق المندوب." />
              <DriverTracking
                streamPath={`/orders/${order.id}/tracking`}
                initial={tracking}
                mapsApiKey={mapsBrowserKey()}
              />
            </Card>
          )}

          {/* Draws itself away to nothing until there is a handover to describe,
              so it needs no guard here. It is the other half of the tracking
              card: one is the order on the road, the other is the order
              arrived, and they are never both true. */}
          <DeliveryProof order={order} />

          <Card>
            <CardHeader title="سجل الحالة" />
            <OrderTimeline events={history} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="flex justify-between text-text-secondary">
      <dt>{label}</dt>
      <dd className="font-medium text-text-primary">{value}</dd>
    </div>
  );
}
