import Link from 'next/link';
import type { ReactNode } from 'react';

import { Badge } from '@jack/web-kit';
import { rethrowAsNotFound } from '@jack/web-kit';
import { Card, CardHeader } from '@jack/web-kit';
import {
  DeliveryIssues,
  DeliveryProof,
  DriverTracking,
  OrderActions,
  OrderTimeline,
} from '@jack/web-kit';
import { isTrackingActive } from '@jack/contracts';
import { mapsBrowserKey } from '@jack/web-kit/server';
import { answerDeliveryIssue, runOrderAction } from '../actions';
import { dateTime, money } from '@jack/web-kit';
import {
  fetchCouriers,
  fetchDeliveryIssues,
  fetchOrder,
  fetchOrderActions,
  fetchOrderHistory,
  fetchOrderTracking,
} from '@/lib/queries';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONE,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from '@jack/web-kit';

/**
 * One order, and everything needed to act on it without leaving the page.
 *
 * The reads are issued together rather than in sequence: they do not depend on
 * one another, and a person standing at a counter should not wait five round
 * trips to find out what to do next.
 */
export default async function OrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const [order, history, actions, couriers, tracking, issues] = await Promise.all([
    fetchOrder(id),
    fetchOrderHistory(id),
    fetchOrderActions(id),
    // Couriers are only needed for one action, and their absence is a message
    // the dispatch form can render - not a reason to fail the whole page.
    fetchCouriers().catch(() => []),
    // Likewise the driver's position: the panel is one card on a page whose
    // real job is telling someone what to do with the order next.
    fetchOrderTracking(id).catch(() => null),
    // And likewise the driver's reports. Caught rather than fatal for the same
    // reason as the two above, with one difference worth noting: an empty list
    // here renders as "no reports", so a swallowed failure says something false
    // rather than nothing. It is still the right trade - the alternative is a
    // 500 on the page somebody opened to accept an order - but it is why the
    // card is drawn from `issues.items` only when the read succeeded.
    fetchDeliveryIssues({ orderId: id }).catch(() => null),
  ]).catch(rethrowAsNotFound);

  const address = order.deliveryAddress;

  return (
    <div className="space-y-lg">
      <div>
        <Link href="/orders" className="text-sm font-medium text-text-link hover:underline">
          ← رجوع إلى الطلبات
        </Link>
      </div>

      <header className="flex flex-wrap items-center justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary" dir="ltr">
            {order.orderNumber}
          </h1>
          <p className="text-sm text-text-secondary">{dateTime(order.placedAt)}</p>
        </div>
        <div className="flex flex-wrap gap-sm">
          <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Badge>
          <Badge tone={order.paymentStatus === 'paid' ? 'success' : 'neutral'}>
            {PAYMENT_STATUS_LABELS[order.paymentStatus]} ·{' '}
            {PAYMENT_METHOD_LABELS[order.paymentMethod]}
          </Badge>
        </div>
      </header>

      <Card>
        <CardHeader title="الإجراء التالي" description="ما يسمح به الخادم على هذا الطلب الآن" />
        <div className="p-xl">
          <OrderActions
            action={runOrderAction}
            orderId={order.id}
            actions={actions}
            couriers={couriers}
          />
        </div>
      </Card>

      {/* Directly under the actions, and above the items. Somebody opening this
          page is deciding what to do with the order, and a driver's "العميل لا
          يرد" is the single most important input to that decision - it cannot
          sit three cards down beside a list of groceries. Drawn only when there
          is something to show: a permanently empty panel at the top of every
          order page is a panel people stop seeing. */}
      {issues !== null && issues.items.length > 0 && (
        <Card as="section">
          <CardHeader
            title="بلاغات المندوب"
            description="ما أبلغ عنه المندوب على هذا الطلب. الردّ يصل إليه كتنبيه."
          />
          <DeliveryIssues action={answerDeliveryIssue} issues={issues.items} />
        </Card>
      )}

      <div className="grid gap-lg lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="الأصناف" />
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
                  {/* The snapshot taken at checkout, not the live catalogue: the
                      picker must find what the customer actually bought. */}
                  <p className="truncate text-sm font-medium text-text-primary">
                    {item.productNameAr}
                  </p>
                  <p className="text-xs text-text-secondary" dir="ltr">
                    {item.sku}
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
                // toOrderDto returns null unless the snapshot is complete, rather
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

          {/* Both conditions, not either. The status says the window should be
              open; the snapshot says the server agrees it is. A card drawn on
              the status alone would sit there empty after a driver's tracking
              was stopped, and one drawn on the snapshot alone would trust a
              page rendered before a delivery finished. */}
          {isTrackingActive(order.status) && tracking !== null && tracking.isTracking && (
            <Card>
              <CardHeader title="موقع المندوب" description="مباشر من تطبيق المندوب" />
              <DriverTracking
                streamPath={`/orders/${order.id}/tracking`}
                initial={tracking}
                // Read here rather than in the client component so there is one
                // accessor for it, with the reasoning attached, instead of a
                // bare `process.env` in two dashboards.
                mapsApiKey={mapsBrowserKey()}
              />
            </Card>
          )}

          {/* Draws itself away to nothing until there is a handover to describe,
              which is why it sits here unguarded. It replaces the tracking card
              in practice: one is the order on the road, the other is the order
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
