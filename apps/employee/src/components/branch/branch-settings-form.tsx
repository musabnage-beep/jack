'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import {
  Card,
  CardHeader,
  FormFeedback,
  SubmitButton,
  TextField,
  emptyActionState,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import type { BranchDetail, BranchHours } from '@jack/contracts';

/**
 * What this branch charges and promises, edited by the person who answers for it.
 *
 * Deliberately not the admin's branch form. The name, the code, the address, the
 * point on the map and the on/off switch are absent because a branch manager
 * does not decide whether their own branch exists or where it is - those stay
 * with an admin, and the API strips them from this route regardless of what is
 * posted to it.
 *
 * What is here is what a manager needs to run the day: the fee, the free-delivery
 * threshold, the minimum basket, the preparation promise, the coverage radius,
 * the branch's phone and the week's hours. Every one of them is charged or
 * enforced by the server, so none of it is cosmetic.
 */
export function BranchSettingsForm({
  action,
  branch,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  branch: BranchDetail;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  return (
    <form action={submit} className="space-y-lg">
      <input type="hidden" name="id" value={branch.id} />

      <FormFeedback state={state} />

      <Card as="section">
        <CardHeader
          title="التوصيل والأسعار"
          description="هذه القيم هي ما يحسب به الخادم فاتورة العميل، وليست عرضاً فقط."
        />
        <div className="grid gap-lg p-xl sm:grid-cols-2">
          <TextField
            id="phone"
            label="هاتف الفرع"
            type="tel"
            dir="ltr"
            defaultValue={branch.phone}
            required
            error={error('phone')}
          />
          <TextField
            id="deliveryRadiusMeters"
            label="نطاق التوصيل (متر)"
            type="number"
            min={500}
            max={100000}
            step={100}
            dir="ltr"
            defaultValue={branch.deliveryRadiusMeters}
            required
            hint="مسافة مستقيمة من موقع الفرع. العنوان خارج النطاق لا يقبل التوصيل."
            error={error('deliveryRadiusMeters')}
          />
          <TextField
            id="deliveryFee"
            label="رسوم التوصيل (ريال)"
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            defaultValue={riyals(branch.deliveryFee)}
            required
            error={error('deliveryFee')}
          />
          <TextField
            id="freeDeliveryThreshold"
            label="حد التوصيل المجاني (ريال)"
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            defaultValue={
              branch.freeDeliveryThreshold === null ? '' : riyals(branch.freeDeliveryThreshold)
            }
            hint="اتركه فارغاً إذا لم يكن هناك توصيل مجاني."
            error={error('freeDeliveryThreshold')}
          />
          <TextField
            id="minimumOrderAmount"
            label="أقل قيمة طلب (ريال)"
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            defaultValue={riyals(branch.minimumOrderAmount)}
            required
            hint="يمنع إتمام الطلب إذا قلّت قيمة السلة عنه. صفر يعني بلا حد."
            error={error('minimumOrderAmount')}
          />
          <TextField
            id="preparationMinutes"
            label="زمن التجهيز (دقيقة)"
            type="number"
            min={1}
            max={240}
            dir="ltr"
            defaultValue={branch.preparationMinutes}
            required
            hint="يُعرض للعميل عند الدفع كوعد بوقت التجهيز."
            error={error('preparationMinutes')}
          />
        </div>
      </Card>

      <Card as="section">
        <CardHeader
          title="ساعات العمل"
          description="بتوقيت الرياض. يوم مغلق لا يقبل الطلبات مهما كانت الأوقات المكتوبة فيه."
        />
        <ul className="divide-y divide-divider">
          {DAYS.map((label, day) => (
            <HoursRow
              key={label}
              day={day}
              label={label}
              hours={branch.hours.find((entry) => entry.dayOfWeek === day)}
              errors={{ opensAt: error(`opensAt-${day}`), closesAt: error(`closesAt-${day}`) }}
            />
          ))}
        </ul>
        <div className="flex justify-end border-t border-divider p-xl">
          <SubmitButton label="حفظ الإعدادات" />
        </div>
      </Card>
    </form>
  );
}

const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const;

function HoursRow({
  day,
  label,
  hours,
  errors,
}: {
  day: number;
  label: string;
  hours: BranchHours | undefined;
  errors: { opensAt: string | undefined; closesAt: string | undefined };
}): ReactNode {
  return (
    <li className="flex flex-wrap items-end gap-lg px-xl py-lg">
      <span className="w-20 pb-md text-sm font-semibold text-text-primary">{label}</span>

      <div className="w-36">
        <TextField
          id={`opensAt-${day}`}
          label="من"
          type="time"
          dir="ltr"
          defaultValue={hours?.opensAt ?? '08:00'}
          required
          error={errors.opensAt}
        />
      </div>

      <div className="w-36">
        <TextField
          id={`closesAt-${day}`}
          label="إلى"
          type="time"
          dir="ltr"
          defaultValue={hours?.closesAt ?? '23:00'}
          required
          error={errors.closesAt}
        />
      </div>

      <label className="flex items-center gap-sm pb-md text-sm text-text-secondary">
        <input
          type="checkbox"
          name={`isClosed-${day}`}
          defaultChecked={hours?.isClosed ?? false}
          className="h-5 w-5 rounded border-border text-primary"
        />
        مغلق
      </label>
    </li>
  );
}

/**
 * Halalas back into a number an input will accept. Display only - the action
 * converts what is typed back into halalas rather than trusting this.
 */
function riyals(halalas: number): string {
  return (halalas / 100).toFixed(2);
}
