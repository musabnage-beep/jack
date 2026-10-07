import type { ReactNode } from 'react';
import type { OrderStatusEventDto } from '@jack/contracts';

import { dateTime } from '../lib/format';
import { ORDER_STATUS_LABELS } from '../lib/labels';

const ACTOR_LABELS: Record<OrderStatusEventDto['actorRole'], string> = {
  customer: 'العميل',
  employee: 'موظف',
  branch_manager: 'مدير فرع',
  admin: 'مدير',
  driver: 'مندوب',
  system: 'النظام',
};

/**
 * The order's history, newest first.
 *
 * Every transition is here, including the `null → pending` row written when the
 * order was created, which is why an order that has moved eight times shows nine
 * entries. Who did it matters as much as what happened: a cancellation by the
 * customer and one by a member of staff are very different conversations.
 */
export function OrderTimeline({ events }: { events: OrderStatusEventDto[] }): ReactNode {
  const newestFirst = [...events].reverse();

  return (
    <ol className="space-y-lg p-xl">
      {newestFirst.map((event) => (
        <li key={event.id} className="flex gap-md">
          <span className="mt-xs h-sm w-sm shrink-0 rounded-pill bg-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-primary">
              {ORDER_STATUS_LABELS[event.toStatus]}
              {event.fromStatus !== null && (
                <span className="font-normal text-text-secondary">
                  {' '}
                  — من {ORDER_STATUS_LABELS[event.fromStatus]}
                </span>
              )}
            </p>
            <p className="text-xs text-text-secondary">
              {dateTime(event.createdAt)} · {ACTOR_LABELS[event.actorRole]}
            </p>
            {event.note !== null && event.note.length > 0 && (
              <p className="mt-xxs text-xs text-text-primary">{event.note}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
