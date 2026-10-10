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
 * from a list closes somebody else's debt, and nothing on the page afterwards
 * would look wrong.
 *
 * The amount is printed on the button and sent nowhere. It is what the server
 * reported outstanding a moment ago, shown so a cashier can compare it with the
 * notes in their hand before pressing; what actually settles is whatever the
 * server finds outstanding when it runs. The two differ only if cash came in
 * meanwhile - the case where the server's figure is the right one.
 *
 * Renders nothing for a driver who owes nothing. A disabled button would invite
 * someone to keep pressing it, and the API answers `NOTHING_TO_SETTLE` anyway.
 */
export function SettleCourierForm({
  courierId,
  courierName,
  outstanding,
}: {
  courierId: string;
  courierName: string;
  outstanding: number;
}): ReactNode {
  const [state, formAction] = useActionState(settleCourier, emptyActionState);

  if (outstanding === 0) return null;

  return (
    <form action={formAction} className="w-full space-y-sm">
      <input type="hidden" name="courierId" value={courierId} />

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
