import type { ReactNode } from 'react';
import type { BranchDetail } from '@jack/contracts';

import { ApiError } from '@jack/web-kit';
import { Button } from '@jack/web-kit';
import { NavLink } from '@jack/web-kit';
import { currentUser, serverFetch } from '@/lib/session';
import { signOut } from './actions';
import {
  IconBranches,
  IconCash,
  IconDashboard,
  IconInventory,
  IconOrders,
  IconProducts,
  IconReports,
  IconSignOut,
} from '@jack/web-kit';

const DESTINATIONS = [
  { href: '/', label: 'الرئيسية', icon: <IconDashboard /> },
  { href: '/orders', label: 'الطلبات', icon: <IconOrders /> },
  { href: '/products', label: 'المنتجات', icon: <IconProducts /> },
  { href: '/inventory', label: 'المخزون', icon: <IconInventory /> },
  // Its own destination rather than a section of التقارير: a report is read at
  // the end of a month, and a driver standing at the counter with cash in hand
  // is waiting now.
  { href: '/finance', label: 'النقد', icon: <IconCash /> },
  { href: '/reports', label: 'التقارير', icon: <IconReports /> },
];

/**
 * The one destination that is not everyone's.
 *
 * Appended for a branch manager rather than gated in place, so the shared list
 * stays a plain list. Hiding it is courtesy, not security: `/branch` checks the
 * role itself and the API refuses the settings and roster requests behind it
 * either way.
 */
const BRANCH_DESTINATION = { href: '/branch', label: 'الفرع', icon: <IconBranches /> };

/**
 * The signed-in shell.
 *
 * The branch name is shown permanently in the sidebar because everything on
 * every screen below is scoped to it. An employee acting on the wrong branch's
 * stock is the expensive mistake this line is here to prevent - and the API
 * would refuse them anyway, so the label and the enforcement agree.
 */
export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}): Promise<ReactNode> {
  const user = await currentUser();
  const branchName = await branchNameFor(user.branchId);
  const destinations =
    user.role === 'branch_manager' ? [...DESTINATIONS, BRANCH_DESTINATION] : DESTINATIONS;

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-[264px] shrink-0 flex-col border-l border-border bg-surface md:flex">
        <div className="border-b border-divider px-xl py-lg">
          <p className="text-lg font-bold text-primary">جاك ماركت</p>
          <p className="text-xs font-medium text-text-secondary">لوحة الموظف</p>
        </div>

        <nav aria-label="التنقل الرئيسي" className="flex-1 space-y-xxs p-md">
          {destinations.map((item) => (
            <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
          ))}
        </nav>

        <div className="space-y-md border-t border-divider p-md">
          <div className="px-lg">
            <p className="truncate text-sm font-semibold text-text-primary">{user.fullName}</p>
            <p className="truncate text-xs text-text-secondary">{branchName}</p>
          </div>
          <form action={signOut}>
            <Button type="submit" variant="ghost" block className="justify-start">
              <IconSignOut />
              تسجيل الخروج
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* The sidebar is off-screen below the tablet breakpoint, so the same
            destinations have to be reachable from the top on a phone. */}
        <nav
          aria-label="التنقل الرئيسي"
          className="flex gap-xxs overflow-x-auto border-b border-border bg-surface p-sm md:hidden"
        >
          {destinations.map((item) => (
            <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
          ))}
        </nav>

        <main className="min-w-0 flex-1 px-lg py-xl md:px-2xl">{children}</main>
      </div>
    </div>
  );
}

/**
 * The branch's name, or an honest placeholder.
 *
 * An admin signing in here has no branch of their own, and a branch that has
 * since been retired will 404 - neither is a reason to fail the whole shell and
 * lock someone out of the orders they came to work on.
 */
async function branchNameFor(branchId: string | null): Promise<string> {
  if (branchId === null) return 'كل الفروع';

  try {
    const branch = await serverFetch<BranchDetail>(`/branches/${branchId}`);
    return branch.name.ar;
  } catch (error) {
    if (error instanceof ApiError) return 'الفرع';
    throw error;
  }
}
