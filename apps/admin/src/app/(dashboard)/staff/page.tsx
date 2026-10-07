import Link from 'next/link';
import type { ReactNode } from 'react';
import { ASSIGNABLE_STAFF_ROLES, USER_STATUSES } from '@jack/contracts';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  Pagination,
  SearchForm,
  USER_ROLE_LABELS,
  USER_ROLE_TONE,
  USER_STATUS_LABELS,
  USER_STATUS_TONE,
  dateOnly,
  relativeTime,
} from '@jack/web-kit';
import { StaffForm } from '@/components/users/staff-form';
import { createStaff } from '../users/actions';
import { enumParam, pageParam, param } from '@/lib/params';
import { fetchBranches, fetchUsers } from '@/lib/queries';
import type { FilterTab } from '@jack/web-kit';
import type { SearchParams } from '@/lib/params';

/**
 * The staff roster.
 *
 * Employees, branch managers and admins in one list, because the question this
 * screen answers - "who can sign in to a dashboard" - has one answer, not three.
 * The role filter narrows it; it does not split it into separate endpoints that
 * would page independently.
 *
 * Creating an account lives on this page rather than behind a route, because it
 * is the only way a dashboard credential comes into existence and burying it
 * would make the roster look read-only.
 */
const ROLE_TABS: readonly FilterTab[] = [
  { value: null, label: 'الكل' },
  { value: 'employee', label: 'الموظفون' },
  { value: 'branch_manager', label: 'مدراء الفروع' },
  { value: 'admin', label: 'المشرفون' },
];

/**
 * The roles this screen is about, taken from the contract rather than retyped,
 * so a role that becomes assignable becomes visible here in the same commit.
 */
const STAFF_ROLES = ASSIGNABLE_STAFF_ROLES;

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const search = param(params, 'search');
  const role = enumParam(params, 'role', STAFF_ROLES);
  const status = enumParam(params, 'status', USER_STATUSES);
  const page = pageParam(params);

  const [result, branches] = await Promise.all([
    fetchUsers({
      roles: role === undefined ? STAFF_ROLES : [role],
      ...(status === undefined ? {} : { status }),
      ...(search === undefined ? {} : { search }),
      page,
    }),
    fetchBranches(),
  ]);

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">الموظفون</h1>
        <p className="text-sm text-text-secondary">
          حسابات الموظفين ومدراء الفروع والمشرفين التي تملك صلاحية الدخول إلى لوحات التحكم.
        </p>
      </header>

      <Card as="section">
        <CardHeader
          title="إضافة حساب"
          description="يستطيع صاحب الحساب الدخول فوراً بالبريد وكلمة المرور."
        />
        <StaffForm action={createStaff} branches={branches} />
      </Card>

      <FilterTabs
        basePath="/staff"
        name="role"
        tabs={ROLE_TABS}
        current={role}
        keep={{ search, status }}
        label="تصفية بالدور"
      />

      <SearchForm
        action="/staff"
        defaultValue={search}
        placeholder="ابحث بالاسم أو رقم الجوال أو البريد"
        hidden={{ role, status }}
      />

      <Card as="section">
        <CardHeader title="قائمة الحسابات" description={`${result.total} حساب.`} />

        {result.items.length === 0 ? (
          <EmptyState title="لا توجد حسابات مطابقة" description="جرّب تغيير كلمة البحث أو الدور." />
        ) : (
          <ul className="divide-y divide-divider">
            {result.items.map((user) => (
              <li key={user.id}>
                <Link
                  href={`/staff/${user.id}`}
                  className="flex flex-wrap items-start justify-between gap-md px-xl py-lg hover:bg-surface-muted"
                >
                  <div className="min-w-0 space-y-xxs">
                    <div className="flex items-center gap-sm">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {user.fullName}
                      </p>
                      <Badge tone={USER_ROLE_TONE[user.role]}>{USER_ROLE_LABELS[user.role]}</Badge>
                      <Badge tone={USER_STATUS_TONE[user.status]}>
                        {USER_STATUS_LABELS[user.status]}
                      </Badge>
                      {user.lockedUntil !== null && <Badge tone="warning">مقفل مؤقتاً</Badge>}
                    </div>
                    <p className="truncate text-xs text-text-secondary" dir="ltr">
                      {user.email ?? user.phone ?? '—'}
                    </p>
                    <p className="text-xs text-text-tertiary">
                      {user.branchName === null ? 'كل الفروع' : user.branchName.ar} · انضم{' '}
                      {dateOnly(user.createdAt)}
                      {user.lastLoginAt !== null && ` · آخر دخول ${relativeTime(user.lastLoginAt)}`}
                    </p>
                  </div>

                  <span className="text-sm font-semibold text-primary">إدارة الحساب</span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <Pagination
          basePath="/staff"
          params={{ search, role, status }}
          page={result.page}
          totalPages={result.totalPages}
          total={result.total}
        />
      </Card>
    </div>
  );
}
