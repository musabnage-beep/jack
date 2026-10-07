import Link from 'next/link';
import type { ReactNode } from 'react';
import type { OrderDto } from '@jack/contracts';

import { Badge } from './badge';
import { money, relativeTime } from '../lib/format';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONE,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from '../lib/labels';

/**
 * One order on the board.
 *
 * The whole row is the link, so the target is the full width of the screen
 * rather than a small "view" affordance at the end of a line of numbers.
 *
 * How long the order has been waiting sits next to the status because together
 * they are the decision: "بانتظار القبول" is unremarkable at one minute and an
 * emergency at forty.
 *
 * `branchLabel` is what an admin's board adds and an employee's does not: an
 * employee is only ever shown their own branch, so naming it on every row would
 * be noise, while an admin reading all branches at once cannot act without it.
 */
export function OrderRow({
  order,
  branchLabel,
}: {
  order: OrderDto;
  branchLabel?: string;
}): ReactNode {
  return (
    <li className="border-b border-divider last:border-b-0">
      <Link
        href={`/orders/${order.id}`}
        className="flex flex-wrap items-center gap-md px-xl py-lg hover:bg-surface-muted"
      >
        <div className="min-w-[140px] flex-1">
          <p className="font-semibold text-text-primary" dir="ltr">
            {order.orderNumber}
          </p>
          <p className="text-xs text-text-secondary">
            {relativeTime(order.placedAt)}
            {branchLabel !== undefined && ` · ${branchLabel}`}
          </p>
        </div>

        <Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Badge>

        <div className="min-w-[120px] text-xs text-text-secondary">
          <p>{PAYMENT_METHOD_LABELS[order.paymentMethod]}</p>
          <p>{PAYMENT_STATUS_LABELS[order.paymentStatus]}</p>
        </div>

        <div className="min-w-[90px] text-xs text-text-secondary">
          {order.items.length} صنف
          <span className="px-xs">·</span>
          {order.fulfillmentType === 'pickup' ? 'استلام' : 'توصيل'}
        </div>

        <p className="min-w-[110px] text-end font-bold text-text-primary">
          {money(order.totals.total)}
        </p>
      </Link>
    </li>
  );
}
