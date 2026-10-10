import type { ReactNode } from 'react';
import type { CashSettlementDto } from '@jack/contracts';

import { EmptyState } from './states';
import { dateTime, integer, money } from '../lib/format';

/**
 * Every count that has been performed, and who performed it.
 *
 * `settledByName` is shown beside the amount because a cash count is somebody's
 * statement, not an event the system observed. A row with no name is a
 * settlement whose author's account has since been deleted - the count still
 * happened, so the row survives the person, and the blank says so rather than
 * inventing an author.
 *
 * `reference` is whatever the branch wrote on the slip. It is evidence for a
 * human, never parsed, and printed verbatim for exactly that reason.
 */
export function SettlementList({ settlements }: { settlements: CashSettlementDto[] }): ReactNode {
  if (settlements.length === 0) {
    return (
      <EmptyState title="لا توجد تسويات" description="ستظهر هنا كل عملية استلام نقد من مندوب." />
    );
  }

  return (
    <ul>
      {settlements.map((settlement) => (
        <li
          key={settlement.id}
          className="flex flex-wrap items-center gap-md border-b border-divider px-xl py-md last:border-b-0"
        >
          <div className="min-w-[150px] flex-1">
            <p className="text-sm font-medium text-text-primary">{settlement.courierName}</p>
            <p className="text-xs text-text-secondary">{dateTime(settlement.settledAt)}</p>
          </div>

          <p className="min-w-[90px] text-xs text-text-secondary">
            {integer(settlement.collectionCount)} طلب
          </p>

          <p className="min-w-[150px] truncate text-xs text-text-secondary">
            {settlement.settledByName === null
              ? 'موظف محذوف'
              : `استلمها ${settlement.settledByName}`}
            {settlement.reference === null || settlement.reference.length === 0
              ? ''
              : ` · ${settlement.reference}`}
          </p>

          <p className="min-w-[110px] text-end text-sm font-semibold text-text-primary">
            {money(settlement.totalAmount)}
          </p>
        </li>
      ))}
    </ul>
  );
}
