import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardHeader, EmptyState } from '@jack/web-kit';
import { ProductForm } from '@/components/products/product-form';
import { createProduct } from '../actions';
import { fetchCategories } from '@/lib/queries';
import { flattenCategories } from '@/lib/categories';

/**
 * Creating a catalogue entry, and nothing more.
 *
 * A new product is not yet on any branch's shelf. Where it is sold, and at what
 * price there, is decided per branch on the product's own page once it exists -
 * which is also why this form takes no branch.
 */
export default async function NewProductPage(): Promise<ReactNode> {
  const tree = await fetchCategories();
  const categories = flattenCategories(tree).map((entry) => ({
    id: entry.node.id,
    label: entry.label,
  }));

  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <Link href="/products" className="text-sm font-semibold text-primary hover:underline">
          ← المنتجات
        </Link>
        <h1 className="text-xl font-bold text-text-primary">منتج جديد</h1>
      </header>

      <Card as="section">
        <CardHeader
          title="بيانات الكتالوج"
          description="تنطبق على كل الفروع. عرضه في فرع معيّن يُضبط بعد الإنشاء."
        />

        {categories.length === 0 ? (
          <EmptyState
            title="لا توجد تصنيفات"
            description="كل منتج ينتمي إلى تصنيف، فأنشئ تصنيفاً أولاً."
            action={
              <Link
                href="/categories"
                className="text-sm font-semibold text-primary hover:underline"
              >
                التصنيفات
              </Link>
            }
          />
        ) : (
          <ProductForm action={createProduct} categories={categories} submitLabel="إنشاء المنتج" />
        )}
      </Card>
    </div>
  );
}
