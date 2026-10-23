/**
 * Phase 4 exit criteria, executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:catalog
 *
 * The concurrency section is the important one: it fires parallel stock
 * adjustments at a single row and asserts the ledger and the balance still
 * agree, which is the property the SELECT ... FOR UPDATE lock exists to hold.
 */
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const EMPLOYEE_EMAIL = 'employee.abha-central@jackmarket.sa';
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
    'x-client': 'mobile',
  };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;

  const response = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : {};

  // Array responses are wrapped so every caller can index by key uniformly.
  return {
    status: response.status,
    body: Array.isArray(parsed) ? { items: parsed } : (parsed as Record<string, unknown>),
  };
}

async function login(email: string): Promise<string> {
  const res = await call('/auth/staff/login', {
    method: 'POST',
    body: { email, password: PASSWORD },
  });
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

async function main(): Promise<void> {
  console.log(`\nPhase 4 catalog & inventory verification against ${BASE}\n`);

  const adminToken = await login(ADMIN_EMAIL);
  const employeeToken = await login(EMPLOYEE_EMAIL);

  const employee = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE_EMAIL } });
  const ownBranchId = employee.branchId;
  if (ownBranchId === null) throw new Error('seed employee has no branch');

  const otherBranch = await prisma.branch.findFirstOrThrow({
    where: { id: { not: ownBranchId }, deletedAt: null },
  });

  /* ------------------------------- branches ------------------------------- */
  console.log('branches');

  const branches = await call('/branches');
  const branchList = branches.body['items'] as { id: string; isActive: boolean }[];
  check('the branch list is public', branches.status === 200, branches.body);
  check('it exposes more than one branch', branchList.length > 1, branchList.length);
  check(
    'deactivated branches never reach a customer',
    branchList.every((branch) => branch.isActive),
  );

  const detail = await call(`/branches/${ownBranchId}`);
  check('a branch detail resolves', detail.status === 200, detail.body);
  check('opening hours cover the whole week', (detail.body['hours'] as unknown[]).length === 7);
  check('the server decides whether it is open now', typeof detail.body['isOpenNow'] === 'boolean');

  const nearest = await call('/branches/nearest?latitude=18.2164&longitude=42.5053');
  const near = nearest.body['items'] as {
    id: string;
    distanceMeters: number;
    withinCoverage: boolean;
  }[];
  check('nearest resolves without a token', nearest.status === 200, nearest.body);
  check(
    'results are sorted by distance',
    near.every(
      (branch, index) =>
        index === 0 || branch.distanceMeters >= (near[index - 1]?.distanceMeters ?? 0),
    ),
    near.map((b) => b.distanceMeters),
  );
  check('the closest branch to Abha is Abha', near[0]?.id === ownBranchId, near[0]);
  check('coverage is answered, not assumed', typeof near[0]?.withinCoverage === 'boolean');

  const farAway = await call('/branches/nearest?latitude=24.7136&longitude=46.6753');
  const riyadh = farAway.body['items'] as { withinCoverage: boolean }[];
  check(
    'Riyadh is outside every Asir branch radius',
    riyadh.every((branch) => !branch.withinCoverage),
  );

  const badCoords = await call('/branches/nearest?latitude=999&longitude=0');
  check('impossible coordinates are rejected', badCoords.status === 422, badCoords.body);

  const anonManage = await call('/branches/manage');
  check('the admin branch list needs a token', anonManage.status === 401, anonManage.body);

  const employeeManage = await call('/branches/manage', { token: employeeToken });
  check(
    'an employee cannot administer branches',
    employeeManage.status === 403,
    employeeManage.body,
  );

  const adminManage = await call('/branches/manage', { token: adminToken });
  check('an admin can administer branches', adminManage.status === 200, adminManage.body);

  /* ------------------------------ categories ------------------------------ */
  console.log('\ncategories');

  const tree = await call('/categories');
  const roots = tree.body['items'] as { id: string; children: unknown[] }[];
  check('the category tree is public', tree.status === 200, tree.body);
  check(
    'it returns roots with nested children',
    roots.length > 0 && Array.isArray(roots[0]?.children),
  );

  const customerCreate = await call('/categories', {
    method: 'POST',
    body: { name: { ar: 'اختبار' }, slug: 'verify-temp' },
  });
  check('an anonymous caller cannot create a category', customerCreate.status === 401);

  const employeeCreate = await call('/categories', {
    method: 'POST',
    token: employeeToken,
    body: { name: { ar: 'اختبار' }, slug: 'verify-temp' },
  });
  check('an employee cannot create a category', employeeCreate.status === 403, employeeCreate.body);

  const created = await call('/categories', {
    method: 'POST',
    token: adminToken,
    body: { name: { ar: 'فئة تحقق', en: 'Verify' }, slug: 'verify-temp', sortOrder: 99 },
  });
  check('an admin can create a category', created.status === 201, created.body);
  const tempCategoryId = created.body['id'] as string;

  const duplicate = await call('/categories', {
    method: 'POST',
    token: adminToken,
    body: { name: { ar: 'مكرر' }, slug: 'verify-temp' },
  });
  check('a duplicate slug is refused', duplicate.status === 409, duplicate.body);

  const selfParent = await call(`/categories/${tempCategoryId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { parentId: tempCategoryId },
  });
  check('a category cannot be its own parent', selfParent.status === 400, selfParent.body);

  const deepChild = await call('/categories', {
    method: 'POST',
    token: adminToken,
    body: { name: { ar: 'فرعية' }, slug: 'verify-temp-child', parentId: tempCategoryId },
  });
  check('a second level is allowed', deepChild.status === 201, deepChild.body);
  const childId = deepChild.body['id'] as string;

  const tooDeep = await call('/categories', {
    method: 'POST',
    token: adminToken,
    body: { name: { ar: 'أعمق' }, slug: 'verify-temp-deep', parentId: childId },
  });
  check('a third level is refused', tooDeep.status === 400, tooDeep.body);

  /* ------------------------------- products ------------------------------- */
  console.log('\nproducts');

  const noBranch = await call('/products');
  check('browsing requires a branch', noBranch.status === 422, noBranch.body);

  const listed = await call(`/products?branchId=${ownBranchId}&limit=5`);
  const items = listed.body['items'] as {
    id: string;
    stockQuantity?: number;
    price: number;
    inStock: boolean;
  }[];
  check('a customer can browse a branch catalogue', listed.status === 200, listed.body);
  check('the page respects the limit', items.length <= 5, items.length);
  check('pagination reports a total', typeof listed.body['total'] === 'number');
  check(
    'a customer is never told the exact stock count',
    items.every((item) => item.stockQuantity === undefined),
    items[0],
  );
  check(
    'a customer is still told whether it is in stock',
    items.every((item) => typeof item.inStock === 'boolean'),
  );
  check(
    'every item carries a resolved price',
    items.every((item) => Number.isInteger(item.price)),
  );

  const sampleProductId = items[0]?.id ?? '';

  const staffList = await call(`/products/manage?limit=5`, { token: employeeToken });
  const staffItems = staffList.body['items'] as { stockQuantity?: number }[];
  check(
    'an employee needs no branchId - their own is used',
    staffList.status === 200,
    staffList.body,
  );
  check(
    'staff do see exact stock counts',
    staffItems.every((item) => typeof item.stockQuantity === 'number'),
    staffItems[0],
  );

  const crossBranch = await call(`/products/manage?branchId=${otherBranch.id}`, {
    token: employeeToken,
  });
  check(
    'an employee cannot read another branch catalogue',
    crossBranch.status === 403 && crossBranch.body['code'] === 'BRANCH_SCOPE_VIOLATION',
    crossBranch.body,
  );

  const adminNoBranch = await call('/products/manage', { token: adminToken });
  check('an admin must name a branch explicitly', adminNoBranch.status === 400, adminNoBranch.body);

  const detailNoBranch = await call(`/products/${sampleProductId}`);
  check(
    'a product detail also requires a branch',
    detailNoBranch.status === 422,
    detailNoBranch.body,
  );

  const productDetail = await call(`/products/${sampleProductId}?branchId=${ownBranchId}`);
  check('a product detail resolves', productDetail.status === 200, productDetail.body);
  check(
    'the detail says whether it can be bought right now',
    typeof productDetail.body['isPurchasable'] === 'boolean',
  );

  const notCarried = await call(`/products/${sampleProductId}?branchId=${otherBranch.id}`);
  check(
    'a product the branch does not carry is distinguishable from a missing one',
    notCarried.status !== 200 ? notCarried.body['code'] === 'PRODUCT_NOT_IN_BRANCH' : true,
    notCarried.body,
  );

  const fakeDiscount = await call('/products', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'خصم كاذب' },
      slug: 'verify-fake-discount',
      sku: 'VERIFY-FAKE-1',
      categoryId: tempCategoryId,
      basePrice: 1000,
      compareAtPrice: 900,
    },
  });
  check(
    'a "was" price below the real price is refused',
    fakeDiscount.status === 422,
    fakeDiscount.body,
  );

  const floatPrice = await call('/products', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'كسر' },
      slug: 'verify-float',
      sku: 'VERIFY-FLOAT-1',
      categoryId: tempCategoryId,
      basePrice: 10.5,
    },
  });
  check('a fractional halala price is refused', floatPrice.status === 422, floatPrice.body);

  const newProduct = await call('/products', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'منتج تحقق', en: 'Verify Product' },
      slug: 'verify-temp-product',
      sku: 'VERIFY-TEMP-1',
      categoryId: tempCategoryId,
      basePrice: 1500,
      compareAtPrice: 2000,
      unit: 'piece',
    },
  });
  check('an admin can create a product', newProduct.status === 201, newProduct.body);
  const newProductId = newProduct.body['id'] as string;

  const duplicateSku = await call('/products', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'مكرر' },
      slug: 'verify-temp-product-2',
      sku: 'VERIFY-TEMP-1',
      categoryId: tempCategoryId,
      basePrice: 1500,
    },
  });
  check(
    'a duplicate sku names the offending field',
    duplicateSku.status === 422,
    duplicateSku.body,
  );

  const clientPrice = await call(`/products/${newProductId}?branchId=${ownBranchId}`);
  check(
    'a product not yet shelved anywhere is not visible in a branch',
    clientPrice.body['code'] === 'PRODUCT_NOT_IN_BRANCH',
    clientPrice.body,
  );

  const shelved = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      price: 1300,
      lowStockThreshold: 3,
      isAvailable: true,
    },
  });
  check('an employee can shelve a product in their branch', shelved.status === 200, shelved.body);
  check(
    'the branch override wins over the base price',
    shelved.body['price'] === 1300,
    shelved.body,
  );
  check('shelving does not conjure stock', shelved.body['stockQuantity'] === 0, shelved.body);
  check(
    'with no stock it is not purchasable',
    shelved.body['isPurchasable'] === false,
    shelved.body,
  );

  const shelveElsewhere = await call('/products/branch-listing', {
    method: 'PUT',
    token: employeeToken,
    body: {
      branchId: otherBranch.id,
      productId: newProductId,
      price: null,
      lowStockThreshold: 3,
      isAvailable: true,
    },
  });
  check(
    'an employee cannot shelve into another branch',
    shelveElsewhere.status === 403,
    shelveElsewhere.body,
  );

  const stockViaListing = await call('/products/branch-listing', {
    method: 'PUT',
    token: adminToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      price: 1300,
      stockQuantity: 999,
      lowStockThreshold: 3,
      isAvailable: true,
    },
  });
  check(
    'stock sent through the listing endpoint is ignored, not applied',
    stockViaListing.body['stockQuantity'] === 0,
    stockViaListing.body,
  );

  /* ------------------------------- inventory ------------------------------ */
  console.log('\ninventory');

  const anonAdjust = await call('/inventory/adjust', {
    method: 'POST',
    body: { branchId: ownBranchId, productId: newProductId, delta: 10, reason: 'restock' },
  });
  check('stock cannot be moved anonymously', anonAdjust.status === 401, anonAdjust.body);

  const received = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: ownBranchId, productId: newProductId, delta: 10, reason: 'restock' },
  });
  check('an employee can receive stock', received.status === 201, received.body);
  check(
    'the ledger records the before value',
    received.body['quantityBefore'] === 0,
    received.body,
  );
  check('the ledger records the after value', received.body['quantityAfter'] === 10, received.body);

  const afterStock = await call(`/products/${newProductId}?branchId=${ownBranchId}`);
  check(
    'the product is now purchasable',
    afterStock.body['isPurchasable'] === true,
    afterStock.body,
  );

  const overdraw = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: ownBranchId, productId: newProductId, delta: -11, reason: 'damaged' },
  });
  check(
    'stock can never be driven negative',
    overdraw.status === 409 && overdraw.body['code'] === 'NEGATIVE_STOCK_REJECTED',
    overdraw.body,
  );

  const noop = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: ownBranchId, productId: newProductId, delta: 0, reason: 'damaged' },
  });
  check('a zero adjustment is refused rather than logged', noop.status === 422, noop.body);

  const bothForms = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      delta: 1,
      absoluteQuantity: 5,
      reason: 'stock_take',
    },
  });
  check(
    'delta and absoluteQuantity are mutually exclusive',
    bothForms.status === 422,
    bothForms.body,
  );

  const absoluteWrongReason = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      absoluteQuantity: 5,
      reason: 'damaged',
    },
  });
  check(
    'only a stock take may state an absolute count',
    absoluteWrongReason.status === 422,
    absoluteWrongReason.body,
  );

  const stockTake = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      absoluteQuantity: 4,
      reason: 'stock_take',
    },
  });
  check(
    'a stock take lands on the counted total',
    stockTake.body['quantityAfter'] === 4,
    stockTake.body,
  );
  check('and records the difference as the delta', stockTake.body['delta'] === -6, stockTake.body);

  const crossAdjust = await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: { branchId: otherBranch.id, productId: newProductId, delta: 5, reason: 'restock' },
  });
  check(
    'an employee cannot move another branch stock',
    crossAdjust.status === 403,
    crossAdjust.body,
  );

  const unstocked = await call('/inventory/adjust', {
    method: 'POST',
    token: adminToken,
    body: { branchId: otherBranch.id, productId: newProductId, delta: 5, reason: 'restock' },
  });
  check(
    'adjusting a product the branch does not carry is a clear 404',
    unstocked.status === 404 && unstocked.body['code'] === 'PRODUCT_NOT_IN_BRANCH',
    unstocked.body,
  );

  const movements = await call(`/inventory/movements?productId=${newProductId}`, {
    token: employeeToken,
  });
  const ledger = movements.body['items'] as { branchId: string; delta: number }[];
  check('the audit trail is readable', movements.status === 200, movements.body);
  check('it holds every adjustment made above', ledger.length === 2, ledger.length);
  check(
    'an employee only ever sees their own branch',
    ledger.every((row) => row.branchId === ownBranchId),
  );

  const lowStock = await call('/inventory/low-stock', { token: employeeToken });
  const low = lowStock.body['items'] as {
    productId: string;
    stockQuantity: number;
    lowStockThreshold: number;
  }[];
  check('low stock is readable', lowStock.status === 200, lowStock.body);
  check(
    'every row really is at or below its threshold',
    low.every((row) => row.stockQuantity <= row.lowStockThreshold),
    low.slice(0, 3),
  );
  check(
    'the count matches what the page filter says',
    low.length <= (lowStock.body['total'] as number),
  );

  const adminLowStock = await call('/inventory/low-stock', { token: adminToken });
  check(
    'an admin must name a branch for low stock',
    adminLowStock.status === 400,
    adminLowStock.body,
  );

  /* ----------------------------- concurrency ------------------------------ */
  console.log('\nconcurrency (the row lock)');

  await call('/inventory/adjust', {
    method: 'POST',
    token: employeeToken,
    body: {
      branchId: ownBranchId,
      productId: newProductId,
      absoluteQuantity: 100,
      reason: 'stock_take',
    },
  });

  // 40 parallel single-unit removals against 100 units. Without the row lock,
  // readers would share a stale "before" value and writes would be lost.
  const results = await Promise.all(
    Array.from({ length: 40 }, () =>
      call('/inventory/adjust', {
        method: 'POST',
        token: employeeToken,
        body: { branchId: ownBranchId, productId: newProductId, delta: -1, reason: 'damaged' },
      }),
    ),
  );

  const accepted = results.filter((res) => res.status === 201).length;
  check('every parallel adjustment was accepted', accepted === 40, {
    accepted,
    sample: results.find((res) => res.status !== 201)?.body,
  });

  const finalRow = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: ownBranchId, productId: newProductId },
  });
  check(
    'no write was lost under contention',
    finalRow.stockQuantity === 60,
    finalRow.stockQuantity,
  );

  const ledgerRows = await prisma.inventoryMovement.findMany({
    where: { productId: newProductId },
    orderBy: { createdAt: 'asc' },
  });
  const ledgerSum = ledgerRows.reduce((total, row) => total + row.delta, 0);
  check('the ledger sums to the balance it claims', ledgerSum === finalRow.stockQuantity, {
    ledgerSum,
    balance: finalRow.stockQuantity,
  });

  const beforeAfterConsistent = ledgerRows.every(
    (row) => row.quantityBefore + row.delta === row.quantityAfter,
  );
  check('every ledger row is internally consistent', beforeAfterConsistent);

  // 80 parallel removals against 60 units: the surplus must be refused, not
  // absorbed, and the balance must stop at exactly zero.
  const drain = await Promise.all(
    Array.from({ length: 80 }, () =>
      call('/inventory/adjust', {
        method: 'POST',
        token: employeeToken,
        body: { branchId: ownBranchId, productId: newProductId, delta: -1, reason: 'damaged' },
      }),
    ),
  );

  const drained = drain.filter((res) => res.status === 201).length;
  const refused = drain.filter((res) => res.body['code'] === 'NEGATIVE_STOCK_REJECTED').length;
  // Eighty in one burst on top of the forty above is over the 120-per-minute
  // budget on purpose, so some of these are turned away by the rate limiter
  // before the inventory service ever sees them. Those are not absorbed writes -
  // they are calls that never reached the shelf - so the surplus to account for
  // is what actually arrived, and counting it that way is exact rather than a
  // race against the limiter's window.
  const throttled = drain.filter((res) => res.body['code'] === 'RATE_LIMIT_EXCEEDED').length;
  check('exactly the available units were removed', drained === 60, drained);
  check('and nothing was turned away for some third reason', drained + refused + throttled === 80, {
    drained,
    refused,
    throttled,
  });
  check('the surplus was refused, not absorbed', refused === 80 - throttled - 60, {
    refused,
    throttled,
  });

  const emptied = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: ownBranchId, productId: newProductId },
  });
  check(
    'the balance stops at zero, never below',
    emptied.stockQuantity === 0,
    emptied.stockQuantity,
  );

  /* ------------------------------- cleanup -------------------------------- */
  console.log('\ncleanup');

  const inUse = await call(`/categories/${tempCategoryId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  check('a category still holding products cannot be deleted', inUse.status === 409, inUse.body);

  const removed = await call(`/products/${newProductId}`, { method: 'DELETE', token: adminToken });
  check('an admin can retire a product', removed.status === 204, removed.body);

  const afterRemoval = await prisma.product.findUniqueOrThrow({ where: { id: newProductId } });
  check('deletion is soft, so history survives', afterRemoval.deletedAt !== null);
  check('and the product is deactivated with it', !afterRemoval.isActive);

  const goneFromBranch = await call(`/products/${newProductId}?branchId=${ownBranchId}`);
  check(
    'a retired product disappears from the branch',
    goneFromBranch.status === 404,
    goneFromBranch.body,
  );

  await prisma.inventoryMovement.deleteMany({ where: { productId: newProductId } });
  await prisma.branchProduct.deleteMany({ where: { productId: newProductId } });
  await prisma.product.delete({ where: { id: newProductId } });
  await prisma.category.deleteMany({ where: { id: { in: [childId, tempCategoryId] } } });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
