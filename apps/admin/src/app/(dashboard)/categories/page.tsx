import Link from 'next/link';
import type { ReactNode } from 'react';

import { Badge, Card, CardHeader, EmptyState, integer } from '@jack/web-kit';
import { CategoryForm } from '@/components/categories/category-form';
import { createCategory } from './actions';
import { flattenCategories } from '@/lib/categories';
import { fetchCategories } from '@/lib/queries';

/**
 * The whole tree on one screen.
 *
 * Flattened into a single indented list rather than nested boxes, because an
 * admin reorganising the catalog needs to compare sort orders across branches of
 * the tree, and nesting hides exactly that.
 *
 * Hidden categories are shown, greyed. They are the ones most likely to be the
 * reason a product has vanished from the app.
 */
export default async function CategoriesPage(): Promise<ReactNode> {
  const tree = await fetchCategories();
  const flat = flattenCategories(tree);
  const visible = flat.filter((entry) => entry.node.isActive).length;

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">التصنيفات</h1>
        <p className="text-sm text-text-secondary">
          {integer(visible)} تصنيف ظاهر من {integer(flat.length)}.
        </p>
      </header>

      <Card as="section">
        <CardHeader
          title="تصنيف جديد"
          description="التصنيف الفارغ لا يظهر للعميل حتى تُضاف إليه منتجات."
        />
        <CategoryForm
          action={createCategory}
          parents={flat.map((entry) => ({ id: entry.node.id, label: entry.label }))}
          submitLabel="إنشاء التصنيف"
        />
      </Card>

      <Card as="section">
        <CardHeader title="الشجرة" description="بالترتيب الذي يراه العميل." />

        {flat.length === 0 ? (
          <EmptyState
            title="لا توجد تصنيفات"
            description="أنشئ تصنيفاً أولاً؛ كل منتج يجب أن ينتمي إلى واحد."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {flat.map(({ node, depth }) => (
              <li key={node.id}>
                <Link
                  href={`/categories/${node.id}`}
                  className="flex flex-wrap items-center justify-between gap-md px-xl py-lg hover:bg-surface-muted"
                  // Indentation is inline because the depth is data, not a fixed
                  // set of classes Tailwind could have generated ahead of time.
                  style={{ paddingInlineStart: `calc(var(--jm-space-xl) + ${depth * 24}px)` }}
                >
                  <div className="flex min-w-0 items-center gap-sm">
                    <p
                      className={
                        node.isActive
                          ? 'truncate text-sm font-semibold text-text-primary'
                          : 'truncate text-sm font-semibold text-text-tertiary'
                      }
                    >
                      {node.name.ar}
                    </p>
                    {!node.isActive && <Badge tone="neutral">مخفي</Badge>}
                    <span className="truncate text-xs text-text-tertiary" dir="ltr">
                      {node.slug}
                    </span>
                  </div>

                  <span className="text-xs text-text-secondary">
                    ترتيب {integer(node.sortOrder)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
