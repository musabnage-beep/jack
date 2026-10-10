'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { FormFeedback, SubmitButton, TextField, money } from '@jack/web-kit';
import { emptyActionState } from '@jack/web-kit';
import { settleCourier } from '@/app/(dashboard)/finance/actions';

/**
 * The button that says "I have this driver's cash."
 *
 * One form per driver, inside their row, so the name on the button and the
 * figure beside it belong to the same person. A single form with a driver
 * dropdown would be less markup and a worse screen: picking the wrong entry
 * closes somebody else's debt, and nothing on the page afterwards would look
 * wrong.
 *
 * The branch is a hidden field because an admin has no branch of their own and
 * the API will not guess one. It comes from the branch this screen is currently
 * showing, which is the branch whose figures are on the row.
 *
 * The amount is printed on the button and sent nowhere. It is what the server
 * reported outstanding a moment ago, shown so it can be compared with the notes
 * in hand; what settles is whatever the server finds outstanding when it runs.
 */
export function SettleCourierForm({
  branchId,
  courierId,
  courierName,
  outstanding,
}: {
  branchId: string;
  courierId: string;
  courierName: string;
  outstanding: number;
}): ReactNode {
  const [state, formAction] = useActionState(settleCourier, emptyActionState);

  if (outstanding === 0) return null;

  return (
    <form action={formAction} className="w-full space-y-sm">
      <input type="hidden" name="courierId" value={courierId} />
      <input type="hidden" name="branchId" value={branchId} />

      <FormFeedback state={state} />

      <TextField
        id={`reference-${courierId}`}
        name="reference"
        label={`مرجع استلام ${courierName}`}
        maxLength={120}
        defaultValue=""
        hint="رقم السند أو المظروف، إن وُجد. يُحفظ كما هو ليراجعه إنسان لاحقاً."
      />

      <SubmitButton label={`استلام ${money(outstanding)}`} />
    </form>
  );
}
