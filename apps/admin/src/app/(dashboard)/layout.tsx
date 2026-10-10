import type { ReactNode } from 'react';

import {
  Button,
  IconBranches,
  IconCash,
  IconCategories,
  IconCoupons,
  IconCouriers,
  IconDashboard,
  IconInventory,
  IconOrders,
  IconProducts,
  IconReports,
  IconSettings,
  IconSignOut,
  IconStaff,
  IconUsers,
  NavLink,
} from '@jack/web-kit';
import { currentUser } from '@/lib/session';
import { signOut } from './actions';

/**
 * The navigation is grouped rather than flat.
 *
 * Fourteen destinations in one list is a wall, and the admin's day is not one
 * activity: they are either looking after people, or the catalogue, or the
 * money. Naming those groups is what makes the list scannable.
 */
const SECTIONS = [
  {
    label: null,
    items: [{ href: '/', label: 'الرئيسية', icon: <IconDashboard /> }],
  },
  {
    label: 'المستخدمون',
    items: [
      { href: '/users', label: 'العملاء', icon: <IconUsers /> },
      { href: '/staff', label: 'الموظفون', icon: <IconStaff /> },
      { href: '/branches', label: 'الفروع', icon: <IconBranches /> },
    ],
  },
  {
    label: 'الكتالوج',
    items: [
      { href: '/categories', label: 'التصنيفات', icon: <IconCategories /> },
      { href: '/products', label: 'المنتجات', icon: <IconProducts /> },
      { href: '/inventory', label: 'المخزون', icon: <IconInventory /> },
    ],
  },
  {
    label: 'المبيعات',
    items: [
      { href: '/orders', label: 'الطلبات', icon: <IconOrders /> },
      { href: '/couriers', label: 'مندوبو التوصيل', icon: <IconCouriers /> },
      { href: '/coupons', label: 'الكوبونات', icon: <IconCoupons /> },
      // Beside التقارير rather than inside it. A report is read at the end of a
      // month; cash a driver is still holding is read today, and burying it one
      // click deeper is how it goes uncounted.
      { href: '/finance', label: 'النقد والتسويات', icon: <IconCash /> },
      { href: '/reports', label: 'التقارير', icon: <IconReports /> },
    ],
  },
  {
    label: 'الإعدادات',
    items: [{ href: '/settings', label: 'إعدادات النظام', icon: <IconSettings /> }],
  },
];

const FLAT = SECTIONS.flatMap((section) => section.items);

/**
 * The signed-in shell.
 *
 * `currentUser` is what actually keeps an employee out: the middleware only
 * proves a session exists, and the role is checked here, on the server, before
 * a single admin screen renders. Hiding the links would not have been enough.
 */
export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}): Promise<ReactNode> {
  const user = await currentUser();

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-[264px] shrink-0 flex-col border-l border-border bg-surface md:flex">
        <div className="border-b border-divider px-xl py-lg">
          <p className="text-lg font-bold text-primary">جاك ماركت</p>
          <p className="text-xs font-medium text-text-secondary">لوحة الإدارة</p>
        </div>

        <nav aria-label="التنقل الرئيسي" className="flex-1 space-y-md overflow-y-auto p-md">
          {SECTIONS.map((section) => (
            <div key={section.label ?? 'root'} className="space-y-xxs">
              {section.label !== null && (
                <p className="px-lg pt-sm text-xs font-semibold text-text-tertiary">
                  {section.label}
                </p>
              )}
              {section.items.map((item) => (
                <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
              ))}
            </div>
          ))}
        </nav>

        <div className="space-y-md border-t border-divider p-md">
          <div className="px-lg">
            <p className="truncate text-sm font-semibold text-text-primary">{user.fullName}</p>
            <p className="truncate text-xs text-text-secondary">مشرف النظام</p>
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
          {FLAT.map((item) => (
            <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
          ))}
        </nav>

        <main className="min-w-0 flex-1 px-lg py-xl md:px-2xl">{children}</main>
      </div>
    </div>
  );
}
