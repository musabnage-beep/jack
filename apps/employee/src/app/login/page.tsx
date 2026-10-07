import type { ReactNode } from 'react';

import { Card, LoginForm } from '@jack/web-kit';
import { signIn } from './actions';

/**
 * Why the user is looking at this screen, in their own terms.
 *
 * "Your session expired" and "you are not allowed in here" are different facts,
 * and telling someone the wrong one sends them to re-type a password that was
 * never the problem.
 */
const REASONS: Record<string, string> = {
  expired: 'انتهت الجلسة. سجّل الدخول مرة أخرى للمتابعة.',
  forbidden: 'هذا الحساب لا يملك صلاحية الدخول إلى لوحة الموظف.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const reasonKey = typeof params['reason'] === 'string' ? params['reason'] : '';
  const reason = REASONS[reasonKey];
  const next = typeof params['next'] === 'string' ? params['next'] : '/';

  return (
    <main className="flex min-h-screen items-center justify-center bg-background-soft px-lg py-5xl">
      <div className="w-full max-w-[420px] space-y-xl">
        <div className="text-center">
          <p className="text-2xl font-bold text-primary">جاك ماركت</p>
          <h1 className="mt-xs text-lg font-semibold text-text-primary">لوحة الموظف</h1>
          <p className="mt-xxs text-sm text-text-secondary">إدارة الطلبات والمخزون الخاصة بفرعك</p>
        </div>

        <Card className="p-xl">
          {reason !== undefined && (
            <p className="mb-lg rounded-md bg-warning-surface px-lg py-md text-sm font-medium text-warning">
              {reason}
            </p>
          )}
          <LoginForm action={signIn} next={next} />
        </Card>
      </div>
    </main>
  );
}
