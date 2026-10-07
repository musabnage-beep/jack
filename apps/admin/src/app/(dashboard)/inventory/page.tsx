import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LowStockItem } from '@jack/contracts';

import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FilterTabs,
  MovementList,
  Pagination,
  integer,
} from '@jack/web-kit';
import { fetchLowStock, fetchMovements } from '@/lib/queries';
import { pageParam } from '@/lib/params';
import { resolveBranchScope } from '@/lib/branch-scope';
import type { SearchParams } from '@/lib/params';

/**
 * Stock, one branch at a time.
 *
 * "What is running out" only means something per branch - a total across the
 * store would not tell anyone what to restock where - so the API refuses an
 * admin who does not name a branch, and the pills at the top are that choice.
 *
 * Adjustments are made on the product's own page, where the current balance and
 * the reorder point are both in front of you. A bare quantity box on a list is
 * how the wrong row gets edited.
 */
export default async function InventoryPage({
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
          <h1 className="text-xl font-bold text-text-primary">المخزون</h1>
        </header>
        <Card as="section">
          <EmptyState
            title="لا يوجد فرع عامل"
            description="الرصيد يخص فرعاً بعينه، فلا توجد أرصدة تُعرض قبل تشغيل فرع واحد على الأقل."
          />
        </Card>
      </div>
    );
  }

  const page = pageParam(params);
  const [lowStock, movements] = await Promise.all([
    fetchLowStock({ branchId: branch.id, page }),
    fetchMovements({ branchId: branch.id }),
  ]);

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">المخزون</h1>
        <p className="text-sm text-text-secondary">النواقص وسجل الحركة في {branch.name.ar}.</p>
      </header>

      <FilterTabs
        basePath="/inventory"
        name="branchId"
        tabs={tabs}
        current={branch.id}
        label="اختيار الفرع"
      />

      <Card as="section">
        <CardHeader
          title="أصناف قاربت على النفاد"
          description={
            lowStock.total === 0
              ? undefined
              : `${integer(lowStock.total)} صنف عند حد إعادة الطلب أو أقل.`
          }
        />

        {lowStock.items.length === 0 ? (
          <EmptyState
            title="لا توجد نواقص"
            description="كل الأصناف فوق حد إعادة الطلب المحدَّد لها في هذا الفرع."
          />
        ) : (
          <ul>
            {lowStock.items.map((item) => (
              <LowStockRow key={item.productId} item={item} branchId={branch.id} />
            ))}
          </ul>
        )}

        <Pagination
          basePath="/inventory"
          params={{ branchId: branch.id }}
          page={lowStock.page}
          totalPages={lowStock.totalPages}
          total={lowStock.total}
        />
      </Card>

      <Card as="section">
        <CardHeader title="أحدث الحركات" description="كل تغيّر في الرصيد، بسببه ووقته." />
        <MovementList movements={movements.items} showProduct />
      </Card>
    </div>
  );
}

function LowStockRow({ item, branchId }: { item: LowStockItem; branchId: string }): ReactNode {
  return (
    <li className="border-b border-divider last:border-b-0">
      <Link
        href={`/products/${item.productId}?branchId=${branchId}`}
        className="flex flex-wrap items-center gap-md px-xl py-lg hover:bg-surface-muted"
      >
        <div className="min-w-[180px] flex-1">
          <p className="font-semibold text-text-primary">{item.name.ar}</p>
          <p className="text-xs text-text-secondary" dir="ltr">
            {item.sku}
          </p>
        </div>

        {!item.isAvailable && <Badge>موقوف عن البيع</Badge>}

        <Badge tone={item.stockQuantity === 0 ? 'error' : 'warning'}>
          {item.stockQuantity === 0 ? 'نفد' : `متبقٍ ${integer(item.stockQuantity)}`}
        </Badge>

        <p className="min-w-[110px] text-end text-xs text-text-secondary">
          حد التنبيه {integer(item.lowStockThreshold)}
        </p>
      </Link>
    </li>
  );
}
