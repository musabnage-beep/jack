'use client';

import { useActionState, useState } from 'react';
import type { ReactNode } from 'react';

import {
  FormFeedback,
  SelectField,
  SubmitButton,
  TextField,
  USER_ROLE_LABELS,
  emptyActionState,
} from '@jack/web-kit';
import type { ActionState } from '@jack/web-kit';
import { ASSIGNABLE_STAFF_ROLES } from '@jack/contracts';
import type { BranchSummary, UserDto, UserRole } from '@jack/contracts';

type StaffRole = (typeof ASSIGNABLE_STAFF_ROLES)[number];

/**
 * The role the picker should start on.
 *
 * `undefined` is a new account and `customer`/`driver` cannot be reached from
 * this form, so anything unrecognised falls to `employee` - the least authority
 * on offer, which is the right way for a default to be wrong.
 */
function asStaffRole(role: UserRole | undefined): StaffRole {
  return ASSIGNABLE_STAFF_ROLES.find((candidate) => candidate === role) ?? 'employee';
}

/** What choosing a role means for the branch below it, said before it is chosen. */
const BRANCH_HINTS: Record<StaffRole, string> = {
  employee: 'الموظف يعمل في فرع واحد ويرى طلباته فقط.',
  branch_manager: 'مدير الفرع يدير فرعاً واحداً: إعداداته وموظفيه وإحصاءاته.',
  admin: 'المشرف يرى كل الفروع، فلا يُربط بفرع واحد.',
};

/**
 * Creating and editing a member of staff.
 *
 * One component for both, because the role/branch rule is the whole difficulty
 * and it must behave identically either way: branch staff - an employee or a
 * branch manager - must belong to exactly one branch, an admin must belong to
 * none. The branch selector therefore reacts to the role picker as you type -
 * not to enforce the rule, which the API does, but so the form stops asking for
 * something it is about to be refused for.
 *
 * The API's answer still wins. When it rejects the pairing it does so as a 422
 * against `branchId`, and that message replaces whatever this form guessed.
 */
export function StaffForm({
  action,
  branches,
  user,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  branches: readonly BranchSummary[];
  user?: UserDto;
}): ReactNode {
  const [state, submit] = useActionState(action, emptyActionState);
  const editing = user !== undefined;

  // Only staff roles are offered: a customer account comes into being by someone
  // proving they hold a phone number, and a driver by an admin issuing a courier
  // record, so neither is creatable here.
  const [role, setRole] = useState<StaffRole>(asStaffRole(user?.role));

  return (
    <form action={submit} className="space-y-lg p-xl">
      {editing && <input type="hidden" name="id" value={user.id} />}

      <FormFeedback state={state} />

      <div className="grid gap-lg sm:grid-cols-2">
        <TextField
          id="fullName"
          label="الاسم الكامل"
          defaultValue={user?.fullName ?? ''}
          required
          minLength={2}
          maxLength={80}
          autoComplete="off"
          error={state.fieldErrors?.fullName}
        />

        <TextField
          id="email"
          label="البريد الإلكتروني"
          type="email"
          dir="ltr"
          defaultValue={user?.email ?? ''}
          required
          autoComplete="off"
          error={state.fieldErrors?.email}
        />

        <TextField
          id="phone"
          label="رقم الجوال"
          type="tel"
          dir="ltr"
          placeholder="+9665XXXXXXXX"
          defaultValue={user?.phone ?? ''}
          hint="اختياري."
          autoComplete="off"
          error={state.fieldErrors?.phone}
        />

        <SelectField
          id="role"
          label="الدور"
          value={role}
          onChange={(event) => {
            setRole(asStaffRole(event.target.value as UserRole));
          }}
          error={state.fieldErrors?.role}
        >
          {ASSIGNABLE_STAFF_ROLES.map((candidate) => (
            <option key={candidate} value={candidate}>
              {USER_ROLE_LABELS[candidate]}
            </option>
          ))}
        </SelectField>

        <SelectField
          id="branchId"
          label="الفرع"
          defaultValue={user?.branchId ?? ''}
          disabled={role === 'admin'}
          hint={BRANCH_HINTS[role]}
          error={state.fieldErrors?.branchId}
        >
          <option value="">بدون فرع</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name.ar}
              {branch.isActive ? '' : ' (متوقف)'}
            </option>
          ))}
        </SelectField>

        {!editing && (
          <TextField
            id="password"
            label="كلمة المرور"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            hint="٨ أحرف على الأقل. يمكن للموظف تغييرها بعد أول دخول."
            error={state.fieldErrors?.password}
          />
        )}
      </div>

      {/*
        A disabled select submits nothing, and an absent `branchId` means "leave
        the branch alone" on edit - which for an admin is exactly right, and for
        a new admin is the `null` the API wants. Sending an empty string instead
        would be a uuid that fails to parse.
      */}
      {role === 'admin' && editing && <input type="hidden" name="branchId" value="" />}

      <SubmitButton label={editing ? 'حفظ التعديلات' : 'إنشاء الحساب'} />
    </form>
  );
}
