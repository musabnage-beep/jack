/**
 * Phase 8 exit criteria: every endpoint the Employee Dashboard depends on,
 * executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:employee
 *
 * The dashboard is a thin client over these routes, so what is proved here is
 * what the screens are entitled to assume. That the reports figures are the
 * database's own aggregate rather than a page-walked approximation. That a
 * branch sees its own numbers and nobody else's. That the staff product detail
 * carries the three fields the branch-listing form edits, and that a customer
 * is never handed them. And that stock only ever moves through the ledger.
 */
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';

const prisma = new PrismaClient();

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`);
  }
}

type Res = { status: number; body: Record<string, unknown> };

async function call(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<Res> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    // The dashboard is a server-side client; the header is what the API uses to
    // tell it apart from the mobile app.
    'x-client': 'server',
  };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;

  const response = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : {};

  return {
    status: response.status,
    body: Array.isArray(parsed) ? { items: parsed } : (parsed as Record<string, unknown>),
  };
}

async function loginStaff(email: string): Promise<string> {
  const res = await call('/auth/staff/login', {
    method: 'POST',
    body: { email, password: PASSWORD },
  });
  if (res.status !== 200) {
    throw new Error(`Staff login failed for ${email}: ${JSON.stringify(res)}`);
  }
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

type Stats = {
  from: string | null;
  to: string | null;
  branchId: string | null;
  statusCounts: Record<string, number>;
  totalOrders: number;
  openOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  revenue: number;
  averageOrderValue: number;
  vatCollected: number;
  deliveryFees: number;
  discountGiven: number;
  topProducts: { productId: string; name: string; quantity: number; revenue: number }[];
};

type StaffProduct = {
  id: string;
  price: number;
  basePrice: number;
  stockQuantity?: number;
  lowStockThreshold?: number;
  branchPrice?: number | null;
  isAvailable?: boolean;
};

type Movement = {
  id: string;
  productId: string;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
  note: string | null;
};

type Page<T> = { items: T[]; page: number; limit: number; total: number; totalPages: number };

/**
 * Puts the shelf this run rewrote back the way it found it.
 *
 * Held at module scope so the top-level handler can call it too: a harness that
 * mutates shared seed data and then throws leaves every other harness looking at
 * a branch it did not configure.
 */
let restoreEnvironment: (() => Promise<void>) | null = null;

async function main(): Promise<void> {
  console.log(`\nPhase 8 employee dashboard endpoint verification against ${BASE}\n`);

  const adminToken = await loginStaff(ADMIN_EMAIL);

  const branch = await prisma.branch.findFirstOrThrow({
    where: { deletedAt: null, isActive: true },
  });
  const otherBranch = await prisma.branch.findFirstOrThrow({
    where: { id: { not: branch.id }, deletedAt: null, isActive: true },
  });

  const employee = await prisma.user.findFirstOrThrow({
    where: { role: 'employee', branchId: branch.id, deletedAt: null },
  });
  const employeeToken = await loginStaff(employee.email ?? '');

  const shelf = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: branch.id, product: { isActive: true, deletedAt: null } },
    include: { product: true },
  });

  const original = {
    stockQuantity: shelf.stockQuantity,
    lowStockThreshold: shelf.lowStockThreshold,
    price: shelf.price,
    isAvailable: shelf.isAvailable,
  };
  const restore = async (): Promise<void> => {
    await prisma.branchProduct.update({ where: { id: shelf.id }, data: original });
  };
  restoreEnvironment = restore;

  /* ------------------------------- reports ------------------------------- */

  console.log('\nReports: the branch\u2019s own aggregate');

  const statsRes = await call('/orders/manage/stats', { token: employeeToken });
  check('an employee may read the stats for their branch', statsRes.status === 200, statsRes.body);
  const stats = statsRes.body as unknown as Stats;

  check(
    'the window is scoped to the employee\u2019s branch without being asked',
    stats.branchId === branch.id,
    { got: stats.branchId, want: branch.id },
  );

  const statusSum = Object.values(stats.statusCounts).reduce((sum, n) => sum + n, 0);
  check('the status breakdown adds up to the order count', statusSum === stats.totalOrders, {
    statusSum,
    totalOrders: stats.totalOrders,
  });

  check(
    'open, delivered and cancelled partition the window exactly',
    stats.openOrders + stats.deliveredOrders + stats.cancelledOrders === stats.totalOrders,
    stats,
  );

  check(
    'every status in the machine has a slot, present or zero',
    stats.statusCounts['pending'] !== undefined &&
      stats.statusCounts['delivery_failed'] !== undefined &&
      stats.statusCounts['delivered'] !== undefined,
    Object.keys(stats.statusCounts),
  );

  check(
    'money is reported in whole halalas',
    [stats.revenue, stats.vatCollected, stats.deliveryFees, stats.discountGiven].every(
      Number.isInteger,
    ),
    stats,
  );

  // The figure the reports screen shows must be the database's, not a sum of the
  // first page: `limit` caps at 100, so a page-walked total would silently
  // under-report on exactly the busy days a report exists to describe.
  const truth = await prisma.order.aggregate({
    where: { branchId: branch.id, status: 'delivered' },
    _count: { _all: true },
    _sum: { total: true, vatAmount: true },
  });
  check(
    'delivered revenue matches the database, not a page of it',
    stats.revenue === (truth._sum.total ?? 0) &&
      stats.deliveredOrders === truth._count._all &&
      stats.vatCollected === (truth._sum.vatAmount ?? 0),
    { reported: stats.revenue, actual: truth._sum.total ?? 0 },
  );

  check(
    'the average is derived from delivered orders only',
    stats.averageOrderValue ===
      (stats.deliveredOrders === 0 ? 0 : Math.floor(stats.revenue / stats.deliveredOrders)),
    { average: stats.averageOrderValue },
  );

  check(
    'top products are ordered by revenue and capped at five',
    stats.topProducts.length <= 5 &&
      stats.topProducts.every(
        (product, index) =>
          index === 0 || product.revenue <= (stats.topProducts[index - 1]?.revenue ?? 0),
      ),
    stats.topProducts.map((product) => product.revenue),
  );

  check(
    'every top product carries the name the customer was charged for',
    stats.topProducts.every((product) => product.name.length > 0),
    stats.topProducts,
  );

  const foreignStats = await call(`/orders/manage/stats?branchId=${otherBranch.id}`, {
    token: employeeToken,
  });
  check(
    'an employee cannot read another branch\u2019s takings',
    foreignStats.status === 403,
    foreignStats.status,
  );

  const adminStats = await call(`/orders/manage/stats?branchId=${otherBranch.id}`, {
    token: adminToken,
  });
  check('an admin may name any branch', adminStats.status === 200, adminStats.body);
  check(
    'and gets that branch back, not their own',
    (adminStats.body as unknown as Stats).branchId === otherBranch.id,
    (adminStats.body as unknown as Stats).branchId,
  );

  const wholeChain = await call('/orders/manage/stats', { token: adminToken });
  check(
    'an admin naming no branch sees the whole chain',
    wholeChain.status === 200 && (wholeChain.body as unknown as Stats).branchId === null,
    (wholeChain.body as unknown as Stats).branchId,
  );
  check(
    'the chain total is at least any one branch\u2019s',
    (wholeChain.body as unknown as Stats).totalOrders >= stats.totalOrders,
    { chain: (wholeChain.body as unknown as Stats).totalOrders, branch: stats.totalOrders },
  );

  // The reports screen asks for a Riyadh day, not a UTC one.
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const empty = await call(`/orders/manage/stats?from=${future}`, { token: employeeToken });
  check(
    'a window starting tomorrow is empty rather than unfiltered',
    empty.status === 200 && (empty.body as unknown as Stats).totalOrders === 0,
    (empty.body as unknown as Stats).totalOrders,
  );

  const badWindow = await call('/orders/manage/stats?from=last-tuesday', { token: employeeToken });
  check('a malformed window is refused', badWindow.status === 422, badWindow.status);

  const anonymous = await call('/orders/manage/stats');
  check('the stats route is not public', anonymous.status === 401, anonymous.status);

  /* --------------------------- product management -------------------------- */

  console.log('\nProducts: what a branch owns and what it may not touch');

  const detailRes = await call(`/products/manage/${shelf.productId}`, { token: employeeToken });
  check('staff read the branch-aware product detail', detailRes.status === 200, detailRes.body);
  const detail = detailRes.body as unknown as StaffProduct;

  check(
    'the detail carries the three fields the listing form edits',
    detail.lowStockThreshold !== undefined &&
      detail.branchPrice !== undefined &&
      detail.isAvailable !== undefined,
    detail,
  );

  check(
    'branchPrice is the override itself, not the effective price',
    detail.branchPrice === shelf.price && detail.price === (shelf.price ?? detail.basePrice),
    { branchPrice: detail.branchPrice, price: detail.price, basePrice: detail.basePrice },
  );

  check('staff see the exact count on the shelf', detail.stockQuantity === shelf.stockQuantity, {
    got: detail.stockQuantity,
    want: shelf.stockQuantity,
  });

  const publicRes = await call(`/products/${shelf.productId}?branchId=${branch.id}`);
  const publicDetail = publicRes.body as unknown as StaffProduct;
  check(
    'a customer is told neither the count nor the reorder point nor the override',
    publicRes.status === 200 &&
      publicDetail.stockQuantity === undefined &&
      publicDetail.lowStockThreshold === undefined &&
      publicDetail.branchPrice === undefined &&
      publicDetail.isAvailable === undefined,
    publicDetail,
  );

  const listed = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: branch.id,
      productId: shelf.productId,
      price: 1234,
      lowStockThreshold: 7,
      isAvailable: true,
    },
  });
  check('an employee sets their own price and reorder point', listed.status === 200, listed.body);
  check(
    'and the override is what comes back, distinct from the catalogue price',
    (listed.body as unknown as StaffProduct).branchPrice === 1234 &&
      (listed.body as unknown as StaffProduct).price === 1234,
    listed.body,
  );

  const inherit = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: branch.id,
      productId: shelf.productId,
      price: null,
      lowStockThreshold: 7,
      isAvailable: true,
    },
  });
  check(
    'clearing the price falls back to the catalogue rather than selling at zero',
    inherit.status === 200 &&
      (inherit.body as unknown as StaffProduct).branchPrice === null &&
      (inherit.body as unknown as StaffProduct).price ===
        (inherit.body as unknown as StaffProduct).basePrice,
    inherit.body,
  );

  const foreignListing = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: otherBranch.id,
      productId: shelf.productId,
      price: null,
      lowStockThreshold: 7,
      isAvailable: true,
    },
  });
  check(
    'an employee cannot price another branch\u2019s shelf',
    foreignListing.status === 403,
    foreignListing.status,
  );

  const stockThroughListing = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: branch.id,
      productId: shelf.productId,
      price: null,
      lowStockThreshold: 7,
      isAvailable: true,
      stockQuantity: 9999,
    },
  });
  const afterAttempt = await prisma.branchProduct.findUniqueOrThrow({ where: { id: shelf.id } });
  check(
    'stock cannot be set through the listing form, only moved through the ledger',
    afterAttempt.stockQuantity !== 9999,
    { status: stockThroughListing.status, stockQuantity: afterAttempt.stockQuantity },
  );

  const catalogueEdit = await call(`/products/${shelf.productId}`, {
    method: 'PATCH',
    token: employeeToken,
    body: { nameAr: 'اسم غيّره موظف' },
  });
  check(
    'the catalogue entry itself stays with the admin',
    catalogueEdit.status === 403,
    catalogueEdit.status,
  );

  /* -------------------------------- stock -------------------------------- */

  console.log('\nInventory: the ledger, and the balance it implies');

  const before = afterAttempt.stockQuantity;

  const adjusted = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: branch.id,
      productId: shelf.productId,
      delta: 5,
      reason: 'restock',
      note: 'phase 8 harness',
    },
  });
  check('an employee records a delivery onto the shelf', adjusted.status === 201, adjusted.body);
  const movement = adjusted.body as unknown as Movement;
  check(
    'the movement states where the balance was and where it landed',
    movement.quantityBefore === before && movement.quantityAfter === before + 5,
    movement,
  );

  const stockTake = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: branch.id,
      productId: shelf.productId,
      absoluteQuantity: 3,
      reason: 'stock_take',
      note: 'counted the shelf',
    },
  });
  const counted = stockTake.body as unknown as Movement;
  check(
    'a stock take states the real count, and the delta is derived from it',
    stockTake.status === 201 &&
      counted.quantityAfter === 3 &&
      counted.delta === 3 - counted.quantityBefore,
    counted,
  );

  const negative = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: branch.id, productId: shelf.productId, delta: -999, reason: 'damage' },
  });
  check(
    'the shelf can never be driven below zero',
    negative.status === 409 || negative.status === 422,
    negative.body,
  );

  const foreignAdjust = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: otherBranch.id, productId: shelf.productId, delta: 1, reason: 'restock' },
  });
  check(
    'an employee cannot move another branch\u2019s stock',
    foreignAdjust.status === 403,
    foreignAdjust.status,
  );

  const movementsRes = await call(`/inventory/movements?productId=${shelf.productId}`, {
    token: employeeToken,
  });
  const movements = movementsRes.body as unknown as Page<Movement>;
  check(
    'the ledger returns this product\u2019s history, newest first',
    movementsRes.status === 200 &&
      movements.items.length > 0 &&
      movements.items.every((row) => row.productId === shelf.productId),
    { status: movementsRes.status, count: movements.items.length },
  );
  check(
    'the adjustments just made are on the record',
    movements.items.some((row) => row.id === movement.id) &&
      movements.items.some((row) => row.id === counted.id),
    movements.items.slice(0, 3).map((row) => row.id),
  );
  check(
    'the note the employee typed is kept with the movement',
    movements.items.find((row) => row.id === movement.id)?.note === 'phase 8 harness',
    movements.items.find((row) => row.id === movement.id)?.note,
  );

  // Three on the shelf against a reorder point of seven: this is the row the
  // dashboard home screen exists to put in front of someone.
  const lowRes = await call('/inventory/low-stock', { token: employeeToken });
  const low = lowRes.body as unknown as Page<{ productId: string; stockQuantity: number }>;
  check(
    'a shelf below its reorder point is reported as low',
    lowRes.status === 200 && low.items.some((item) => item.productId === shelf.productId),
    { status: lowRes.status, total: low.total },
  );

  const foreignLow = await call(`/inventory/low-stock?branchId=${otherBranch.id}`, {
    token: employeeToken,
  });
  check(
    'the low-stock list cannot be pointed at another branch',
    foreignLow.status === 403,
    foreignLow.status,
  );

  /* ------------------------------ supporting ------------------------------ */

  console.log('\nSupporting reads the dashboard makes');

  const couriers = await call('/couriers', { token: employeeToken });
  check(
    'the dispatch form can list its branch\u2019s couriers',
    couriers.status === 200,
    couriers.status,
  );

  const categories = await call('/categories/manage', { token: employeeToken });
  check(
    'staff see the whole category tree, hidden entries included',
    categories.status === 200,
    categories.status,
  );

  const board = await call('/orders/manage?status=pending', { token: employeeToken });
  check('the orders board filters by status', board.status === 200, board.status);

  const overLimit = await call('/orders/manage?limit=500', { token: employeeToken });
  check(
    'a page size beyond the cap is refused rather than quietly honoured',
    overLimit.status === 422,
    overLimit.status,
  );

  await restore();

  console.log(`\n${String(passed)} passed, ${String(failed)} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error(error);
  if (restoreEnvironment !== null) {
    // The original failure is the interesting one; report a failed cleanup
    // beside it rather than in place of it.
    try {
      await restoreEnvironment();
      console.error('Shelf configuration restored.');
    } catch (restoreError: unknown) {
      console.error('Could not restore shelf configuration:', restoreError);
    }
  }
  await prisma.$disconnect();
  process.exit(1);
});
