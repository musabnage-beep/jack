import Link from 'next/link';
import type { ReactNode } from 'react';
import type { CategoryNode, ProductListItem } from '@jack/contracts';

import { Badge } from '@jack/web-kit';
import { Card } from '@jack/web-kit';
import { EmptyState } from '@jack/web-kit';
import { Pagination } from '@jack/web-kit';
import { SearchForm } from '@jack/web-kit';
import { cn } from '@jack/web-kit';
import { fetchCategories, fetchStaffProducts } from '@/lib/queries';
import { integer, money } from '@jack/web-kit';
import { PRODUCT_UNIT_LABELS } from '@jack/web-kit';

/**
 * The branch's shelf.
 *
 * Stock is the reason this screen exists, so it is the column that carries the
 * colour: an employee scanning it is looking for what has run out, not for what
 * something costs. The catalogue itself is the Admin Dashboard's to edit; from
 * here a branch sets its own price, its reorder point, and whether it is selling
 * the item today.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const search = typeof params['search'] === 'string' ? params['search'] : undefined;
  const categoryId = typeof params['categoryId'] === 'string' ? params['categoryId'] : undefined;
  const page = asPage(params['page']);

  const [products, categories] = await Promise.all([
    fetchStaffProducts({
      ...(search === undefined ? {} : { search }),
      ...(categoryId === undefined ? {} : { categoryId }),
      page,
    }),
    fetchCategories(),
  ]);

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">المنتجات</h1>
        <p className="text-sm text-text-secondary">أسعار فرعك ومخزونه</p>
      </header>

      <SearchForm
        action="/products"
        placeholder="ابحث بالاسم أو الرمز"
        defaultValue={search}
        hidden={{ categoryId }}
      />

      <nav aria-label="تصفية حسب التصنيف" className="flex flex-wrap gap-sm">
        <CategoryChip
          label="كل التصنيفات"
          href={hrefFor({ search })}
          active={categoryId === undefined}
        />
        {flatten(categories).map((category) => (
          <CategoryChip
            key={category.id}
            label={category.name.ar}
            href={hrefFor({ search, categoryId: category.id })}
            active={categoryId === category.id}
          />
        ))}
      </nav>

      <Card as="section">
        {products.items.length === 0 ? (
          <EmptyState
            title="لا توجد منتجات مطابقة"
            description="جرّب بحثاً آخر، أو اختر تصنيفاً مختلفاً."
          />
        ) : (
          <ul>
            {products.items.map((product) => (
              <ProductRow key={product.id} product={product} />
            ))}
          </ul>
        )}

        <Pagination
          basePath="/products"
          params={{ search, categoryId }}
          page={products.page}
          totalPages={products.totalPages}
          total={products.total}
        />
      </Card>
    </div>
  );
}

function ProductRow({ product }: { product: ProductListItem }): ReactNode {
  // Staff always get the real count; the optional field is for the customer view
  // of the same shape, which is deliberately not told how many are left.
  const stock = product.stockQuantity ?? 0;

  return (
    <li className="border-b border-divider last:border-b-0">
      <Link
        href={`/products/${product.id}`}
        className="flex flex-wrap items-center gap-md px-xl py-lg hover:bg-surface-muted"
      >
        <div className="min-w-[180px] flex-1">
          <p className="font-semibold text-text-primary">{product.name.ar}</p>
          <p className="text-xs text-text-secondary" dir="ltr">
            {product.sku}
          </p>
        </div>

        <Badge tone={product.isPurchasable ? 'success' : 'neutral'}>
          {product.isPurchasable ? 'معروض' : 'غير معروض'}
        </Badge>

        <p className="min-w-[110px] text-sm text-text-secondary">
          {integer(stock)} {PRODUCT_UNIT_LABELS[product.unit]}
        </p>

        <p className="min-w-[110px] text-end font-bold text-text-primary">{money(product.price)}</p>
      </Link>
    </li>
  );
}

function CategoryChip({
  label,
  href,
  active,
}: {
  label: string;
  href: string;
  active: boolean;
}): ReactNode {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'inline-flex min-h-[40px] items-center rounded-pill px-lg text-sm font-medium',
        active
          ? 'bg-primary text-on-primary'
          : 'border border-border bg-surface text-text-secondary hover:bg-surface-muted',
      )}
    >
      {label}
    </Link>
  );
}

/** The tree read as one list: this is a filter bar, not a navigation hierarchy. */
function flatten(nodes: CategoryNode[]): CategoryNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

function hrefFor(params: { search?: string; categoryId?: string }): string {
  const query = new URLSearchParams();
  if (params.search !== undefined && params.search.length > 0) query.set('search', params.search);
  if (params.categoryId !== undefined) query.set('categoryId', params.categoryId);
  const search = query.toString();
  return search.length > 0 ? `/products?${search}` : '/products';
}

function asPage(value: string | string[] | undefined): number {
  if (typeof value !== 'string') return 1;
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}
