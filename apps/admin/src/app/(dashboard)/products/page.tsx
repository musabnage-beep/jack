import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  Pagination,
  SearchForm,
  integer,
  money,
} from '@jack/web-kit';
import type { FilterTab } from '@jack/web-kit';
import { fetchCategories, fetchProducts } from '@/lib/queries';
import { pageParam, param } from '@/lib/params';
import { resolveBranchScope } from '@/lib/branch-scope';
import type { SearchParams } from '@/lib/params';

/**
 * The catalogue, read through one branch.
 *
 * The branch pills are not a convenience filter: the API answers this endpoint
 * for a branch and refuses an admin who does not name one, because the price and
 * the stock on this page belong to a branch and not to the store. Switching the
 * pill therefore changes what every row says, not which rows appear.
 *
 * Only top-level categories are offered as pills. A deeper tree would wrap into
 * a wall of pills that is harder to read than the search box beside it.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const { branch, tabs } = await resolveBranchScope(params);

  if (branch === null) {
    return (
      <div className="space-y-lg">
        <header>
          <h1 className="text-xl font-bold text-text-primary">المنتجات</h1>
        </header>
        <Card as="section">
          <EmptyState
            title="لا يوجد فرع عامل"
            description="سعر المنتج ورصيده يخصّان فرعاً بعينه، فلا يمكن عرض الكتالوج قبل تشغيل فرع واحد على الأقل."
          />
        </Card>
      </div>
    );
  }

  const search = param(params, 'search');
  const page = pageParam(params);

  const tree = await fetchCategories();
  const requestedCategory = param(params, 'categoryId');
  const categoryId = tree.some((node) => node.id === requestedCategory)
    ? requestedCategory
    : undefined;

  const result = await fetchProducts({
    branchId: branch.id,
    ...(search === undefined ? {} : { search }),
    ...(categoryId === undefined ? {} : { categoryId }),
    page,
  });

  const categoryTabs: readonly FilterTab[] = [
    { value: null, label: 'كل التصنيفات' },
    ...tree.map((node) => ({ value: node.id, label: node.name.ar })),
  ];

  return (
    <div className="space-y-lg">
      <header className="flex flex-wrap items-start justify-between gap-lg">
        <div>
          <h1 className="text-xl font-bold text-text-primary">المنتجات</h1>
          <p className="text-sm text-text-secondary">
            الأسعار والأرصدة المعروضة تخص {branch.name.ar}.
          </p>
        </div>
        <Link
          href="/products/new"
          className="rounded-md bg-primary px-lg py-md text-sm font-semibold text-on-primary hover:bg-primary-hover"
        >
          منتج جديد
        </Link>
      </header>

      <FilterTabs
        basePath="/products"
        name="branchId"
        tabs={tabs}
        current={branch.id}
        keep={{ search, categoryId }}
        label="اختيار الفرع"
      />

      <FilterTabs
        basePath="/products"
        name="categoryId"
        tabs={categoryTabs}
        current={categoryId}
        keep={{ search, branchId: branch.id }}
        label="تصفية بالتصنيف"
      />

      <SearchForm
        action="/products"
        defaultValue={search}
        placeholder="ابحث بالاسم أو رقم الصنف"
        hidden={{ branchId: branch.id, categoryId }}
      />

      <Card as="section">
        <CardHeader title="الكتالوج" description={`${integer(result.total)} منتج.`} />

        {result.items.length === 0 ? (
          <EmptyState
            title="لا توجد منتجات مطابقة"
            description="جرّب تغيير التصنيف أو كلمة البحث، أو أنشئ منتجاً جديداً."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {result.items.map((product) => (
              <li key={product.id}>
                <Link
                  href={`/products/${product.id}?branchId=${branch.id}`}
                  className="flex flex-wrap items-start justify-between gap-lg px-xl py-lg hover:bg-surface-muted"
                >
                  <div className="min-w-0 space-y-xxs">
                    <div className="flex flex-wrap items-center gap-sm">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {product.name.ar}
                      </p>
                      {!product.isPurchasable && (
                        <Badge tone={product.inStock ? 'neutral' : 'warning'}>
                          {product.inStock ? 'غير معروض' : 'نفد المخزون'}
                        </Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-text-tertiary" dir="ltr">
                      {product.sku}
                    </p>
                  </div>

                  <div className="space-y-xxs text-end">
                    <p className="text-sm font-semibold text-text-primary">
                      {money(product.price)}
                    </p>
                    {product.stockQuantity !== undefined && (
                      <p className="text-xs text-text-secondary">
                        الرصيد {integer(product.stockQuantity)}
                      </p>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <Pagination
          basePath="/products"
          params={{ search, categoryId, branchId: branch.id }}
          page={result.page}
          totalPages={result.totalPages}
          total={result.total}
        />
      </Card>
    </div>
  );
}
