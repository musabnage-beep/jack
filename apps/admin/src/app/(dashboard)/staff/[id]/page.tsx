import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  USER_ROLE_LABELS,
  USER_ROLE_TONE,
  USER_STATUS_LABELS,
  USER_STATUS_TONE,
  dateTime,
  rethrowAsNotFound,
} from '@jack/web-kit';
import { AccountActions } from '@/components/users/account-actions';
import { PasswordReset } from '@/components/users/password-reset';
import { StaffForm } from '@/components/users/staff-form';
import { updateUser } from '../../users/actions';
import { currentUser } from '@/lib/session';
import { fetchBranches, fetchUser } from '@/lib/queries';

/**
 * One staff account.
 *
 * The three panels are separated by consequence, not by tidiness: editing the
 * profile is routine, setting a password ends the holder's sessions, and
 * suspending or deleting removes their access altogether.
 *
 * An admin viewing their own record gets the profile form and nothing else. The
 * API refuses self-suspension, self-demotion and self-deletion outright - the
 * recovery path from locking yourself out is a database console - so offering
 * the buttons would only produce a refusal the person could not act on.
 */
export default async function StaffMemberPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const [user, branches, actor] = await Promise.all([
    fetchUser(id).catch(rethrowAsNotFound),
    fetchBranches(),
    currentUser(),
  ]);

  const isSelf = actor.id === user.id;

  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <Link href="/staff" className="text-sm font-semibold text-primary hover:underline">
          ← الموظفون
        </Link>
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{user.fullName}</h1>
          <Badge tone={USER_ROLE_TONE[user.role]}>{USER_ROLE_LABELS[user.role]}</Badge>
          <Badge tone={USER_STATUS_TONE[user.status]}>{USER_STATUS_LABELS[user.status]}</Badge>
          {isSelf && <Badge tone="neutral">حسابك</Badge>}
        </div>
        <p className="text-xs text-text-tertiary">
          {user.lastLoginAt === null
            ? 'لم يسجّل الدخول بعد'
            : `آخر دخول ${dateTime(user.lastLoginAt)}`}
          {user.lockedUntil !== null && ` · مقفل حتى ${dateTime(user.lockedUntil)}`}
        </p>
      </header>

      <Card as="section">
        <CardHeader title="بيانات الحساب" description="الاسم وبيانات الاتصال والدور والفرع." />
        <StaffForm action={updateUser} branches={branches} user={user} />
      </Card>

      {!isSelf && (
        <>
          <Card as="section">
            <CardHeader
              title="كلمة المرور"
              description="تُستخدم عندما ينسى صاحب الحساب كلمته أو يُشتبه في تسريبها."
            />
            <PasswordReset id={user.id} />
          </Card>

          <Card as="section">
            <CardHeader
              title="الوصول"
              description="الإيقاف يُنهي الجلسات الحالية فوراً. الحذف يُخفي الحساب ويحرّر بريده ورقمه لإعادة التسجيل."
            />
            <div className="px-xl py-lg">
              <AccountActions id={user.id} status={user.status} />
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
