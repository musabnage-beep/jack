'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';

import { Card, CardHeader, FormFeedback, SubmitButton, TextField } from '@jack/web-kit';
import { emptyActionState } from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import type { BranchDetail, BranchHours } from '@jack/contracts';

/**
 * Everything the store charges and promises at one branch.
 *
 * Money is entered in riyals and stored in halalas; the conversion happens once,
 * in the action, so nothing here does arithmetic on a displayed string. The
 * hours grid is always seven rows, because the API requires a full week - a
 * branch with four rows is not "partly configured", it is invalid.
 *
 * `code` appears only when creating. It is what staff and paperwork call this
 * branch, so it is fixed once rather than left editable.
 */
export function BranchForm({
  action,
  branch,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  branch?: BranchDetail;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const editing = branch !== undefined;

  const error = (field: string): string | undefined => state.fieldErrors?.[field];

  return (
    <form action={submit} className="space-y-lg">
      {editing && <input type="hidden" name="id" value={branch.id} />}

      <FormFeedback state={state} />

      <Card as="section">
        <CardHeader title="التعريف" description="ما يراه العميل عند اختيار الفرع." />
        <div className="grid gap-lg p-xl sm:grid-cols-2">
          <TextField
            id="nameAr"
            label="الاسم (عربي)"
            defaultValue={branch?.name.ar ?? ''}
            required
            error={error('nameAr')}
          />
          <TextField
            id="nameEn"
            label="الاسم (إنجليزي)"
            dir="ltr"
            defaultValue={branch?.name.en ?? ''}
            hint="اختياري."
            error={error('nameEn')}
          />
          {!editing && (
            <TextField
              id="code"
              label="الرمز"
              dir="ltr"
              placeholder="abha-central"
              required
              hint="حروف إنجليزية صغيرة وشرطات. لا يمكن تغييره بعد الإنشاء."
              error={error('code')}
            />
          )}
          <TextField
            id="phone"
            label="هاتف الفرع"
            type="tel"
            dir="ltr"
            defaultValue={branch?.phone ?? ''}
            required
            error={error('phone')}
          />
          <TextField
            id="cityAr"
            label="المدينة (عربي)"
            defaultValue={branch?.city.ar ?? ''}
            required
            error={error('cityAr')}
          />
          <TextField
            id="cityEn"
            label="المدينة (إنجليزي)"
            dir="ltr"
            defaultValue={branch?.city.en ?? ''}
            hint="اختياري."
            error={error('cityEn')}
          />
          <TextField
            id="addressAr"
            label="العنوان (عربي)"
            defaultValue={branch?.address.ar ?? ''}
            required
            error={error('addressAr')}
          />
          <TextField
            id="addressEn"
            label="العنوان (إنجليزي)"
            dir="ltr"
            defaultValue={branch?.address.en ?? ''}
            hint="اختياري."
            error={error('addressEn')}
          />
        </div>
      </Card>

      <Card as="section">
        <CardHeader
          title="التوصيل"
          description="هذه القيم هي ما يحسب به الخادم فاتورة العميل، وليست عرضاً فقط."
        />
        <div className="grid gap-lg p-xl sm:grid-cols-2">
          <TextField
            id="latitude"
            label="خط العرض"
            type="number"
            step="any"
            dir="ltr"
            defaultValue={branch?.coordinates.latitude ?? ''}
            required
            error={error('latitude')}
          />
          <TextField
            id="longitude"
            label="خط الطول"
            type="number"
            step="any"
            dir="ltr"
            defaultValue={branch?.coordinates.longitude ?? ''}
            required
            error={error('longitude')}
          />
          <TextField
            id="deliveryRadiusMeters"
            label="نطاق التوصيل (متر)"
            type="number"
            min={500}
            max={100000}
            step={100}
            dir="ltr"
            defaultValue={branch?.deliveryRadiusMeters ?? 5000}
            required
            hint="مسافة مستقيمة من موقع الفرع. العنوان خارج النطاق لا يقبل التوصيل."
            error={error('deliveryRadiusMeters')}
          />
          <TextField
            id="preparationMinutes"
            label="زمن التجهيز (دقيقة)"
            type="number"
            min={1}
            max={240}
            dir="ltr"
            defaultValue={branch?.preparationMinutes ?? 30}
            required
            hint="يُعرض للعميل عند الدفع كوعد بوقت التجهيز."
            error={error('preparationMinutes')}
          />
          <TextField
            id="deliveryFee"
            label="رسوم التوصيل (ريال)"
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            defaultValue={riyals(branch?.deliveryFee ?? 0)}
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
              branch?.freeDeliveryThreshold == null ? '' : riyals(branch.freeDeliveryThreshold)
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
            defaultValue={riyals(branch?.minimumOrderAmount ?? 0)}
            required
            hint="يمنع إتمام الطلب إذا قلّت قيمة السلة عنه. صفر يعني بلا حد."
            error={error('minimumOrderAmount')}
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
              hours={branch?.hours.find((entry) => entry.dayOfWeek === day)}
              errors={{
                opensAt: error(`opensAt-${day}`),
                closesAt: error(`closesAt-${day}`),
              }}
            />
          ))}
        </ul>
      </Card>

      <Card as="section">
        <CardHeader
          title="التشغيل"
          description="الفرع المتوقف يختفي من التطبيق ولا يقبل طلبات جديدة، وتبقى طلباته السابقة كما هي."
        />
        <div className="flex flex-wrap items-center justify-between gap-lg p-xl">
          <label className="flex items-center gap-sm text-sm font-medium text-text-primary">
            <input
              type="checkbox"
              name="isActive"
              defaultChecked={branch?.isActive ?? true}
              className="h-5 w-5 rounded border-border text-primary"
            />
            الفرع عامل ويستقبل الطلبات
          </label>

          <SubmitButton label={editing ? 'حفظ الفرع' : 'إنشاء الفرع'} />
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
