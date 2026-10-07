import Link from 'next/link';
import type { ReactNode } from 'react';

import { AdjustStockForm } from '@/components/inventory/adjust-stock-form';
import { Badge } from '@jack/web-kit';
import { BranchListingForm } from '@/components/products/branch-listing-form';
import { Card, CardHeader } from '@jack/web-kit';
import { EmptyState } from '@jack/web-kit';
import { MovementList } from '@jack/web-kit';
import { fetchMovements, fetchStaffProduct } from '@/lib/queries';
import { integer, money } from '@jack/web-kit';
import { PRODUCT_UNIT_LABELS } from '@jack/web-kit';
import { rethrowAsNotFound } from '@jack/web-kit';

/**
 * One product as this branch holds it.
 *
 * Pricing and stock sit side by side because they are the two things a branch
 * actually controls, and the movement log sits under them because it is the
 * answer to "why is the count what it is" - the question that follows every
 * surprising number on the shelf.
 */
export default async function ProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactNode> {
  const { id } = await params;

  const [product, movements] = await Promise.all([
    fetchStaffProduct(id),
    fetchMovements({ productId: id }),
  ]).catch(rethrowAsNotFound);

  const stock = product.stockQuantity ?? 0;
  const listed = product.lowStockThreshold !== undefined;

  return (
    <div className="space-y-lg">
      <div>
        <Link href="/products" className="text-sm font-medium text-text-link hover:underline">
          ← رجوع إلى المنتجات
        </Link>
      </div>

      <header className="flex flex-wrap items-center justify-between gap-md">
        <div>
          <h1 className="text-xl font-bold text-text-primary">{product.name.ar}</h1>
          <p className="text-sm text-text-secondary" dir="ltr">
            {product.sku}
            {product.barcode === null ? '' : ` · ${product.barcode}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-sm">
          <Badge tone={product.isPurchasable ? 'success' : 'neutral'}>
            {product.isPurchasable ? 'معروض للبيع' : 'غير معروض'}
          </Badge>
          <Badge tone={stock <= (product.lowStockThreshold ?? 0) ? 'warning' : 'neutral'}>
            الرصيد {integer(stock)} {PRODUCT_UNIT_LABELS[product.unit]}
          </Badge>
          <Badge>{money(product.price)}</Badge>
        </div>
      </header>

      {!listed && (
        // No BranchProduct row yet, so there is nothing to move stock against.
        // Saving the pricing form creates it.
        <p className="rounded-md border border-warning bg-warning-surface px-lg py-md text-sm font-medium text-warning">
          هذا المنتج غير مُدرج في فرعك بعد. احفظ بيانات التسعير أدناه لإدراجه، ثم سجّل رصيده.
        </p>
      )}

      <div className="grid gap-lg lg:grid-cols-2">
        <Card>
          <CardHeader
            title="تسعير الفرع"
            description="الاسم والصورة والتصنيف تُدار من لوحة الإدارة."
          />
          <BranchListingForm product={product} />
        </Card>

        <Card>
          <CardHeader title="حركة المخزون" description="كل تعديل يُسجَّل باسمك وبسببه." />
          {listed ? (
            <AdjustStockForm productId={product.id} currentQuantity={stock} />
          ) : (
            <EmptyState
              title="أدرج المنتج أولاً"
              description="لا يمكن تسجيل حركة مخزون لمنتج غير مُدرج في الفرع."
            />
          )}
        </Card>
      </div>

      <Card as="section">
        <CardHeader title="سجل الحركات" description="أحدث الحركات على هذا الصنف في فرعك." />
        <MovementList movements={movements.items} />
      </Card>
    </div>
  );
}
