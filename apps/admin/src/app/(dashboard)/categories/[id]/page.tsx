import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { Badge, Card, CardHeader, integer } from '@jack/web-kit';
import { CategoryDelete } from '@/components/categories/category-delete';
import { CategoryForm } from '@/components/categories/category-form';
import { updateCategory } from '../actions';
import { fetchCategories } from '@/lib/queries';
import { findCategory, flattenCategories, subtreeIds } from '@/lib/categories';

/**
 * One category.
 *
 * Read out of the tree rather than fetched on its own, because the parent picker
 * needs the whole tree anyway and the node itself must be excluded from it along
 * with its descendants. One request answers both questions.
 */
export default async function CategoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;
  const tree = await fetchCategories();

  const category = findCategory(tree, id);
  if (category === undefined) notFound();

  const excluded = subtreeIds(category);
  const parents = flattenCategories(tree)
    .filter((entry) => !excluded.has(entry.node.id))
    .map((entry) => ({ id: entry.node.id, label: entry.label }));

  const childCount = category.children.length;

  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <Link href="/categories" className="text-sm font-semibold text-primary hover:underline">
          ← التصنيفات
        </Link>
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{category.name.ar}</h1>
          <Badge tone={category.isActive ? 'success' : 'neutral'}>
            {category.isActive ? 'ظاهر' : 'مخفي'}
          </Badge>
        </div>
        <p className="text-xs text-text-tertiary" dir="ltr">
          {category.slug}
        </p>
      </header>

      <Card as="section">
        <CardHeader
          title="بيانات التصنيف"
          description={
            childCount === 0
              ? 'لا توجد تصنيفات فرعية تحته.'
              : `يحتوي على ${integer(childCount)} تصنيف فرعي.`
          }
        />
        <CategoryForm
          action={updateCategory}
          parents={parents}
          category={category}
          submitLabel="حفظ التصنيف"
        />
      </Card>

      <Card as="section">
        <CardHeader
          title="حذف التصنيف"
          description="لا يُحذف تصنيف يحتوي على منتجات أو تصنيفات فرعية. لإخفائه عن العملاء مؤقتاً استخدم خيار الظهور بالأعلى."
        />
        <CategoryDelete id={category.id} />
      </Card>
    </div>
  );
}
