import type { ReactNode } from 'react';
import type { CodCollectionDto } from '@jack/contracts';

import { Badge } from './badge';
import { EmptyState } from './states';
import { dateTime, money } from '../lib/format';
import {
  COD_COLLECTION_STATUS_LABELS,
  COD_COLLECTION_STATUS_TONE,
  PAYMENT_STATUS_LABELS,
} from '../lib/labels';

/**
 * Cash, one order at a time.
 *
 * Each row carries two statuses on purpose. The collection's own status answers
 * "where is the money", and the order's `paymentStatus` answers "is the order
 * paid" - and a delivered cash order is `collected` and `غير مدفوع` at the same
 * time. Showing them together is how an employee learns that this is correct
 * rather than raising it as a bug, which is the whole reason the two live in
 * separate columns in the database.
 *
 * The variance line only appears when it is non-zero. A column of zeros teaches
 * the eye to skip the column, and the one row that matters is the row the eye
 * then skips.
 */
export function CollectionList({
  collections,
  voidAction,
}: {
  collections: CodCollectionDto[];
  /** Rendered per row. Given the collection, returns the control. */
  voidAction?: (collection: CodCollectionDto) => ReactNode;
}): ReactNode {
  if (collections.length === 0) {
    return (
      <EmptyState
        title="لا توجد مبالغ نقدية في هذه الفترة"
        description="تُسجَّل تلقائياً عند تسليم طلب مدفوع عند الاستلام."
      />
    );
  }

  return (
    <ul>
      {collections.map((collection) => (
        <li
          key={collection.id}
          className="flex flex-wrap items-center gap-md border-b border-divider px-xl py-md last:border-b-0"
        >
          <div className="min-w-[150px] flex-1">
            <p className="text-sm font-medium text-text-primary">{collection.orderNumber}</p>
            <p className="text-xs text-text-secondary">
              {collection.courierName} · {dateTime(collection.collectedAt)}
            </p>
          </div>

          <Badge tone={COD_COLLECTION_STATUS_TONE[collection.status]}>
            {COD_COLLECTION_STATUS_LABELS[collection.status]}
          </Badge>

          <Badge tone="neutral">{PAYMENT_STATUS_LABELS[collection.paymentStatus]}</Badge>

          <div className="min-w-[110px] text-end">
            <p className="text-sm font-semibold text-text-primary">
              {money(collection.collectedAmount)}
            </p>
            {collection.variance !== 0 && (
              <p className="text-xs font-semibold text-error" dir="ltr">
                {collection.variance > 0 ? '+' : ''}
                {money(collection.variance)}
              </p>
            )}
          </div>

          <div className="min-w-[150px] text-end text-xs text-text-secondary">
            {collection.voidedAt !== null
              ? `ألغي · ${collection.voidReason ?? ''}`
              : collection.settledAt !== null
                ? `سُوِّي ${dateTime(collection.settledAt)}`
                : 'بانتظار التسوية'}
          </div>

          {voidAction?.(collection)}
        </li>
      ))}
    </ul>
  );
}
