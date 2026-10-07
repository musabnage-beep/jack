import type { ReactNode } from 'react';
import type { InventoryMovementRecord } from '@jack/contracts';

import { EmptyState } from './states';
import { dateTime } from '../lib/format';
import { MOVEMENT_REASON_LABELS } from '../lib/labels';

/**
 * The stock ledger, read back.
 *
 * Each line shows the balance before and after, not just the delta, because a
 * ledger you cannot reconcile against the shelf is a ledger nobody trusts. The
 * sign is written out as well as coloured, so the direction survives a black and
 * white printout and a colour-blind reader.
 *
 * Shared by both dashboards: an employee reading their branch's ledger and an
 * admin reading any branch's are looking at the same rows, and a line that read
 * differently in the two screens would be a reconciliation argument waiting to
 * happen.
 */
export function MovementList({
  movements,
  showProduct = false,
}: {
  movements: InventoryMovementRecord[];
  showProduct?: boolean;
}): ReactNode {
  if (movements.length === 0) {
    return (
      <EmptyState
        title="لا توجد حركات مسجّلة"
        description="ستظهر هنا كل عمليات التوريد والجرد والبيع."
      />
    );
  }

  return (
    <ul>
      {movements.map((movement) => (
        <li
          key={movement.id}
          className="flex flex-wrap items-center gap-md border-b border-divider px-xl py-md last:border-b-0"
        >
          <span
            className={
              movement.delta < 0
                ? 'min-w-[64px] font-bold text-error'
                : 'min-w-[64px] font-bold text-success'
            }
            dir="ltr"
          >
            {movement.delta > 0 ? '+' : ''}
            {movement.delta}
          </span>

          <div className="min-w-[160px] flex-1">
            <p className="text-sm font-medium text-text-primary">
              {showProduct ? movement.productName.ar : MOVEMENT_REASON_LABELS[movement.reason]}
            </p>
            <p className="text-xs text-text-secondary">
              {showProduct ? `${MOVEMENT_REASON_LABELS[movement.reason]} · ` : ''}
              {dateTime(movement.createdAt)}
            </p>
          </div>

          {movement.note !== null && movement.note.length > 0 && (
            <p className="min-w-0 flex-1 truncate text-xs text-text-secondary">{movement.note}</p>
          )}

          <p className="min-w-[110px] text-end text-xs text-text-secondary" dir="ltr">
            {movement.quantityBefore} → {movement.quantityAfter}
          </p>
        </li>
      ))}
    </ul>
  );
}
