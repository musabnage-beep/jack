import type { ReactNode } from 'react';
import type { OrderDto } from '@jack/contracts';

import { Card, CardHeader } from './card';
import { dateTime, money } from '../lib/format';
import { PAYMENT_STATUS_LABELS } from '../lib/labels';

/**
 * What the handover left behind: who, when, witnessed how, and how much cash.
 *
 * Drawn only once there is a delivery to describe. `proof` is null until the
 * order is delivered, so the absence of the card is the answer to "has this been
 * handed over" and there is no empty version of it sitting on every open order
 * promising details that do not exist yet.
 *
 * The card exists because of the conversation that happens days later - a
 * customer says the order never arrived, and somebody has to look. Every row here
 * is chosen for that conversation and nothing is here for completeness: the code
 * itself is not shown, because knowing which four digits were used settles
 * nothing that `verifiedAt` has not already settled, and a dashboard that renders
 * yesterday's doorstep secrets is a dashboard somebody screenshots.
 */
export function DeliveryProof({ order }: { order: OrderDto }): ReactNode {
  const delivery = order.delivery;
  const proof = delivery?.proof ?? null;
  if (delivery === null || proof === null) return null;

  const position =
    proof.latitude === null || proof.longitude === null
      ? null
      : `${proof.latitude.toFixed(5)}, ${proof.longitude.toFixed(5)}`;

  return (
    <Card as="section">
      <CardHeader title="إثبات التسليم" description="ما سجّله الخادم عند الباب." />
      <dl className="space-y-md px-xl py-lg text-sm">
        <Row
          label="وقت التسليم"
          value={delivery.deliveredAt === null ? '—' : dateTime(delivery.deliveredAt)}
        />
        <Row
          label="المندوب"
          value={delivery.courierName ?? 'مندوب خارجي'}
          detail={delivery.courierPhone}
        />

        {/* The one row a manager is actually reading. Two legitimate ways to
            close a delivery, told apart rather than merged: the customer read a
            code back at a known minute, or a member of staff closed the order
            out on the driver's word. */}
        {proof.verifiedAt === null ? (
          <Row
            label="التحقق"
            value="أُغلق من الفرع بدون رمز"
            detail="لم يؤكد العميل الاستلام برمز."
            tone="warning"
          />
        ) : (
          <Row
            label="التحقق"
            value="أكّد العميل الاستلام برمزه"
            detail={dateTime(proof.verifiedAt)}
            tone="success"
          />
        )}

        {/* Coordinates and not an address. This is the last reading the driver's
            own phone reported before the courier was released, copied as it went
            past; reverse-geocoding it into a street name would dress a rough
            fix up as a certainty. */}
        {position !== null && <Row label="موقع المندوب" value={position} ltr />}

        {proof.recipientNote !== null && proof.recipientNote.length > 0 && (
          <Row label="ملاحظة المندوب" value={proof.recipientNote} />
        )}

        {/* Deliberately worded as a debt and not as a payment. The driver is
            carrying the notes; whether the branch has counted them is what
            `paymentStatus` is for, and it is printed right next to the figure so
            nobody reads "delivered" as "settled". */}
        {delivery.codCollectedAmount !== null && (
          <Row
            label="نقد بحوزة المندوب"
            value={money(delivery.codCollectedAmount)}
            detail={`حالة الدفع: ${PAYMENT_STATUS_LABELS[order.paymentStatus]} — التسليم لا يعني التحصيل.`}
            tone={order.paymentStatus === 'paid' ? 'success' : 'warning'}
          />
        )}

        {proof.imageUrl !== null && (
          <div>
            <dt className="text-text-secondary">صورة التسليم</dt>
            <dd className="mt-sm">
              {/* A plain anchor rather than an inline preview. The image is an
                  exception, it is looked at on purpose, and loading one on every
                  delivered order would ship a photo of somebody's front door to
                  anyone who opened the page to check a price. */}
              <a
                href={proof.imageUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-text-link hover:underline"
              >
                عرض الصورة
              </a>
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function Row({
  label,
  value,
  detail,
  tone,
  ltr = false,
}: {
  label: string;
  value: string;
  detail?: string | null;
  tone?: 'success' | 'warning';
  ltr?: boolean;
}): ReactNode {
  const valueColour =
    tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : 'text-text-primary';

  return (
    <div>
      <dt className="text-text-secondary">{label}</dt>
      <dd className={`font-medium ${valueColour}`} dir={ltr ? 'ltr' : undefined}>
        {value}
      </dd>
      {detail !== undefined && detail !== null && detail.length > 0 && (
        <dd className="mt-xxs text-xs text-text-secondary" dir={ltr ? 'ltr' : undefined}>
          {detail}
        </dd>
      )}
    </div>
  );
}
