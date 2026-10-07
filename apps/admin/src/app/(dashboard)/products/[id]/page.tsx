import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  MovementList,
  PRODUCT_UNIT_LABELS,
  money,
  rethrowAsNotFound,
} from '@jack/web-kit';
import { AdjustStockForm } from '@/components/inventory/adjust-stock-form';
import { BranchListingForm } from '@/components/products/branch-listing-form';
import { ProductDelete } from '@/components/products/product-delete';
import { ProductForm } from '@/components/products/product-form';
import { setBranchListing, updateProduct } from '../actions';
import { fetchCategories, fetchMovements, fetchProduct } from '@/lib/queries';
import { flattenCategories } from '@/lib/categories';
import { resolveBranchScope } from '@/lib/branch-scope';
import type { SearchParams } from '@/lib/params';

/**
 * One product, in two halves.
 *
 * Above: the catalogue entry, which every branch shares. Below: what the branch
 * named in the URL does with it. They are separate forms on purpose - saving a
 * corrected Arabic name should not be able to reprice one branch, and a branch
 * whose price is left blank keeps following the catalogue as that catalogue
 * changes.
 */
export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { branch, tabs } = await resolveBranchScope(query);

  if (branch === null) {
    return (
      <div className="space-y-lg">
        <Back />
        <Card as="section">
          <EmptyState
            title="لا يوجد فرع عامل"
            description="بيانات المنتج تُقرأ من خلال فرع، فلا يمكن عرضها قبل تشغيل فرع واحد على الأقل."
          />
        </Card>
      </div>
    );
  }

  const [product, tree, movements] = await Promise.all([
    fetchProduct(id, branch.id).catch(rethrowAsNotFound),
    fetchCategories(),
    fetchMovements({ branchId: branch.id, productId: id }),
  ]);

  const categories = flattenCategories(tree).map((entry) => ({
    id: entry.node.id,
    label: entry.label,
  }));

  return (
    <div className="space-y-lg">
      <Back />

      <header className="space-y-xs">
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="text-xl font-bold text-text-primary">{product.name.ar}</h1>
          <Badge tone={product.isActive ? 'success' : 'neutral'}>
            {product.isActive ? 'مفعّل' : 'موقوف'}
          </Badge>
        </div>
        <p className="text-xs text-text-tertiary" dir="ltr">
          {product.sku} · {product.slug}
        </p>
        <p className="text-sm text-text-secondary">
          يُباع بـ{PRODUCT_UNIT_LABELS[product.unit]} · السعر الأساسي {money(product.basePrice)}
        </p>
      </header>

      <Card as="section">
        <CardHeader title="بيانات الكتالوج" description="تنطبق على كل الفروع." />
        <ProductForm
          action={updateProduct}
          categories={categories}
          product={product}
          submitLabel="حفظ المنتج"
        />
      </Card>

      <Card as="section">
        <CardHeader title="الفرع" description="السعر والعرض أدناه يخصّان الفرع المختار وحده." />
        <div className="px-xl pt-lg">
          <FilterTabs
            basePath={`/products/${product.id}`}
            name="branchId"
            tabs={tabs}
            current={branch.id}
            label="اختيار الفرع"
          />
        </div>

        <BranchListingForm
          action={setBranchListing}
          basePrice={product.basePrice}
          branchLabel={branch.name.ar}
          branchId={branch.id}
          productId={product.id}
          branchPrice={product.branchPrice ?? null}
          lowStockThreshold={product.lowStockThreshold ?? 5}
          isAvailable={product.isAvailable ?? true}
          stockQuantity={product.stockQuantity}
        />
      </Card>

      <Card as="section">
        <CardHeader
          title="حركة المخزون"
          description="الرصيد لا يُكتب مباشرة: كل تغيّر يُسجَّل بسببه وبمن أجراه."
        />
        <AdjustStockForm
          branchId={branch.id}
          branchLabel={branch.name.ar}
          productId={product.id}
          currentQuantity={product.stockQuantity ?? 0}
        />
        <MovementList movements={movements.items} />
      </Card>

      <Card as="section">
        <CardHeader
          title="حذف المنتج"
          description="لإيقافه في فرع واحد فقط، أزل علامة العرض بالأعلى بدلاً من الحذف."
        />
        <ProductDelete id={product.id} />
      </Card>
    </div>
  );
}

function Back(): ReactNode {
  return (
    <Link href="/products" className="text-sm font-semibold text-primary hover:underline">
      ← المنتجات
    </Link>
  );
}
