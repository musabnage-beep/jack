import type { ReactNode } from 'react';
import { USER_STATUSES } from '@jack/contracts';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  Pagination,
  SearchForm,
  USER_STATUS_LABELS,
  USER_STATUS_TONE,
  dateOnly,
  relativeTime,
} from '@jack/web-kit';
import { AccountActions } from '@/components/users/account-actions';
import { enumParam, pageParam, param } from '@/lib/params';
import { fetchUsers } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';
import type { SearchParams } from '@/lib/params';

/**
 * The customer roster.
 *
 * Separate from the staff screen even though both read the same endpoint,
 * because they are different jobs: nobody browsing customers wants a page that
 * could accidentally mint an admin credential. A customer has no role and no
 * branch to change, so the only controls offered here are the two that apply,
 * and the API refuses the rest regardless of what this page renders.
 */
const STATUS_TABS: readonly FilterTab[] = [
  { value: null, label: 'الكل' },
  { value: 'active', label: 'نشط' },
  { value: 'suspended', label: 'موقوف' },
];

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const search = param(params, 'search');
  const status = enumParam(params, 'status', USER_STATUSES);
  const page = pageParam(params);

  const result = await fetchUsers({
    roles: ['customer'],
    ...(status === undefined ? {} : { status }),
    ...(search === undefined ? {} : { search }),
    page,
  });

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">العملاء</h1>
        <p className="text-sm text-text-secondary">
          حسابات العملاء المسجَّلة. يُنشئ العميل حسابه بنفسه عبر رقم جواله.
        </p>
      </header>

      <FilterTabs
        basePath="/users"
        name="status"
        tabs={STATUS_TABS}
        current={status}
        keep={{ search }}
        label="تصفية بالحالة"
      />

      <SearchForm
        action="/users"
        defaultValue={search}
        placeholder="ابحث بالاسم أو رقم الجوال أو البريد"
        hidden={{ status }}
      />

      <Card as="section">
        <CardHeader title="قائمة العملاء" description={`${result.total} حساب.`} />

        {result.items.length === 0 ? (
          <EmptyState
            title="لا توجد حسابات مطابقة"
            description="جرّب تغيير كلمة البحث أو الحالة."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {result.items.map((user) => (
              <li
                key={user.id}
                className="flex flex-wrap items-start justify-between gap-lg px-xl py-lg"
              >
                <div className="min-w-0 space-y-xxs">
                  <div className="flex items-center gap-sm">
                    <p className="truncate text-sm font-semibold text-text-primary">
                      {user.fullName}
                    </p>
                    <Badge tone={USER_STATUS_TONE[user.status]}>
                      {USER_STATUS_LABELS[user.status]}
                    </Badge>
                  </div>
                  <p className="truncate text-xs text-text-secondary" dir="ltr">
                    {user.phone ?? user.email ?? '—'}
                  </p>
                  <p className="text-xs text-text-tertiary">
                    انضم {dateOnly(user.createdAt)}
                    {user.lastLoginAt !== null && ` · آخر دخول ${relativeTime(user.lastLoginAt)}`}
                  </p>
                </div>

                <AccountActions id={user.id} status={user.status} />
              </li>
            ))}
          </ul>
        )}

        <Pagination
          basePath="/users"
          params={{ search, status }}
          page={result.page}
          totalPages={result.totalPages}
          total={result.total}
        />
      </Card>
    </div>
  );
}
