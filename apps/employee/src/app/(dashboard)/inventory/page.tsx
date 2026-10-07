import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LowStockItem } from '@jack/contracts';

import { Badge } from '@jack/web-kit';
import { Card, CardHeader } from '@jack/web-kit';
import { EmptyState } from '@jack/web-kit';
import { MovementList } from '@jack/web-kit';
import { Pagination } from '@jack/web-kit';
import { fetchLowStock, fetchMovements } from '@/lib/queries';
import { integer } from '@jack/web-kit';

/**
 * The stock screen.
 *
 * What has run low comes first, because that is the only part of inventory that
 * asks for a decision today; the ledger below it is the record you consult when
 * a number looks wrong. Adjustments are made on the product's own page, where
 * the current balance and the reorder point are both in front of you - a bare
 * quantity box on a list is how the wrong row gets edited.
 */
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const params = await searchParams;
  const page = asPage(params['page']);

  const [lowStock, movements] = await Promise.all([fetchLowStock({ page }), fetchMovements({})]);

  return (
    <div className="space-y-lg">
      <header>
        <h1 className="text-xl font-bold text-text-primary">المخزون</h1>
        <p className="text-sm text-text-secondary">النواقص وسجل حركة المخزون في فرعك</p>
      </header>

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
            description="كل الأصناف فوق حد إعادة الطلب المحدَّد لها."
          />
        ) : (
          <ul>
            {lowStock.items.map((item) => (
              <LowStockRow key={item.productId} item={item} />
            ))}
          </ul>
        )}

        <Pagination
          basePath="/inventory"
          params={{}}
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

function LowStockRow({ item }: { item: LowStockItem }): ReactNode {
  return (
    <li className="border-b border-divider last:border-b-0">
      <Link
        href={`/products/${item.productId}`}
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

function asPage(value: string | string[] | undefined): number {
  if (typeof value !== 'string') return 1;
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}
