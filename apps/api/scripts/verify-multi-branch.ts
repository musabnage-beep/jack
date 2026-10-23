/**
 * The multi-branch exit criteria, executed against a running API and a real
 * database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:multi-branch
 *
 * The claim under test is the one that is easiest to assert and hardest to
 * prove: that a branch is *data*. Opening one needs no migration, no deploy, no
 * second dashboard and no branch-shaped `if` anywhere in the codebase - an admin
 * fills in a form and the branch is immediately a first-class tenant of the same
 * system, with its own manager, its own shelf, its own drivers and its own
 * orders, visible to nobody else.
 *
 * So this harness opens two branches through the ordinary admin endpoint and
 * then tries to make them leak into each other from every direction there is:
 * the stats screen, the roster, the stock ledger, the order queue, the branch's
 * own settings, and a driver's phone. Every refusal is asserted, and so is every
 * permitted read, because a scope that denies everything is not isolation - it is
 * a broken dashboard.
 *
 * Nothing is faked. The branches are created, stocked, staffed and dispatched
 * from through the same HTTP surface the Admin and Employee dashboards call, and
 * a real customer places a real order at a branch that did not exist when the
 * server started.
 */
import { PrismaClient } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
// The seeded admin's password, and the one this harness sets on the branch
// managers it creates. Both come from the environment so that a run against any
// database other than a freshly seeded local one does not need the file edited;
// the literals are the local seed defaults and are kept only so that
// `pnpm db:deploy && pnpm db:seed && verify:multi-branch` still works with no
// setup. Neither value is ever logged - `check` prints status codes, never
// request bodies that carry a password.
//
// `||` rather than `??` on purpose: `.env.example` ships both of these blank,
// so a copied `.env` sets them to the empty string. An empty password means
// "not configured", not a password to try and be refused with.
const STAFF_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe!2026';
const MANAGER_PASSWORD = process.env.VERIFY_MANAGER_PASSWORD || 'HarnessPass!2026';
const CUSTOMER_PHONE = '+966512345601';
const OTP_CODE = '123456';

/** Everything this harness mints carries it, so an aborted run can be swept. */
const HARNESS_PREFIX = 'harness-mb-';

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

function section(title: string): void {
  console.log(`\n${title}`);
}

type Res = { status: number; body: Record<string, unknown> };

async function call(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    token?: string;
    mobile?: boolean;
    idempotencyKey?: string;
  } = {},
): Promise<Res> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-client': init.mobile === true ? 'mobile' : 'server',
  };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.idempotencyKey !== undefined) headers['Idempotency-Key'] = init.idempotencyKey;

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

function rows(res: Res): Array<Record<string, unknown>> {
  const items = res.body['items'] ?? res.body['data'];
  return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
}

async function loginStaff(email: string, password = STAFF_PASSWORD): Promise<string> {
  const res = await call('/auth/staff/login', { method: 'POST', body: { email, password } });
  if (res.status !== 200)
    throw new Error(`Staff login failed for ${email}: ${JSON.stringify(res.body)}`);
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/**
 * A driver signs in with a real OTP, exactly as a customer does. The code is
 * planted by rewriting the stored hash with the application's own HMAC, because
 * the API - correctly - never returns it.
 */
async function loginByOtp(phone: string): Promise<string> {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (secret === undefined) throw new Error('JWT_REFRESH_SECRET must be set to run this script');

  await prisma.otpCode.deleteMany({ where: { phone } });
  const request = await call('/auth/otp/request', {
    method: 'POST',
    body: { phone, purpose: 'login' },
    mobile: true,
  });
  if (request.status !== 200) {
    throw new Error(`OTP request failed for ${phone}: ${JSON.stringify(request.body)}`);
  }

  const codeHash = createHmac('sha256', secret).update(`otp:v1:${phone}:${OTP_CODE}`).digest('hex');
  await prisma.otpCode.updateMany({
    where: { phone, purpose: 'login', consumedAt: null },
    data: { codeHash },
  });

  const verify = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone, code: OTP_CODE },
    mobile: true,
  });
  if (verify.status !== 200) {
    throw new Error(`OTP verify failed for ${phone}: ${JSON.stringify(verify.body)}`);
  }
  return (verify.body['tokens'] as { accessToken: string }).accessToken;
}

/** Open around the clock, so nothing here depends on the wall clock. */
const allDay = Array.from({ length: 7 }, (_, dayOfWeek) => ({
  dayOfWeek,
  opensAt: '00:00',
  closesAt: '23:59',
  isClosed: false,
}));

/* --------------------------------------------------------------- cleanup --- */

const created: {
  branchIds: string[];
  userIds: string[];
  courierIds: string[];
  orderIds: string[];
  addressIds: string[];
} = { branchIds: [], userIds: [], courierIds: [], orderIds: [], addressIds: [] };

/**
 * Removes what this run made, in foreign-key order.
 *
 * Orders are cancelled through the API first rather than deleted, because an
 * order holding a courier is the one piece of state that outlives a crashed run
 * and poisons the next one: the driver stays `busy`, and `DRIVER_UNAVAILABLE`
 * then looks like a defect instead of residue.
 */
async function cleanup(adminToken: string | null): Promise<void> {
  if (adminToken !== null) {
    for (const branchId of created.branchIds) {
      await call(`/branches/${branchId}`, { method: 'DELETE', token: adminToken });
    }
  }

  const orderIds = created.orderIds;
  if (orderIds.length > 0) {
    await prisma.codCollection.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.delivery.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderStatusEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  if (created.courierIds.length > 0) {
    await prisma.courier.deleteMany({ where: { id: { in: created.courierIds } } });
  }
  if (created.userIds.length > 0) {
    await prisma.session.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.addressIds.length > 0) {
    await prisma.address.deleteMany({ where: { id: { in: created.addressIds } } });
  }
  if (created.branchIds.length > 0) {
    const ids = created.branchIds;
    await prisma.inventoryMovement.deleteMany({ where: { branchId: { in: ids } } });
    await prisma.cartItem.deleteMany({ where: { cart: { branchId: { in: ids } } } });
    await prisma.cart.deleteMany({ where: { branchId: { in: ids } } });
    await prisma.branchProduct.deleteMany({ where: { branchId: { in: ids } } });
    await prisma.branchHours.deleteMany({ where: { branchId: { in: ids } } });
    await prisma.branch.deleteMany({ where: { id: { in: ids } } });
  }
}

/** Sweeps whatever an earlier aborted run left behind, by its prefix. */
async function sweepPreviousRuns(): Promise<void> {
  const stale = await prisma.branch.findMany({
    where: { code: { startsWith: HARNESS_PREFIX } },
    select: { id: true },
  });
  const staleUsers = await prisma.user.findMany({
    where: { email: { startsWith: HARNESS_PREFIX } },
    select: { id: true },
  });
  if (stale.length === 0 && staleUsers.length === 0) return;

  created.branchIds = stale.map((row) => row.id);
  created.userIds = staleUsers.map((row) => row.id);
  const staleOrders = await prisma.order.findMany({
    where: { branchId: { in: created.branchIds } },
    select: { id: true },
  });
  created.orderIds = staleOrders.map((row) => row.id);
  created.courierIds = (
    await prisma.courier.findMany({
      where: { branchId: { in: created.branchIds } },
      select: { id: true },
    })
  ).map((row) => row.id);

  await cleanup(null);
  console.log(
    `  (swept ${String(stale.length)} branch(es) and ${String(staleUsers.length)} account(s) from an earlier run)`,
  );
  created.branchIds = [];
  created.userIds = [];
  created.courierIds = [];
  created.orderIds = [];
}

/* ------------------------------------------------------------------ main --- */

async function main(): Promise<void> {
  console.log(`Verifying multi-branch isolation against ${BASE}\n`);
  await sweepPreviousRuns();

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const runId = String(Date.now()).slice(-7);

  /* ------------------------------------------------------------------- 1 -- */

  section('1. An admin opens two branches from the Admin Dashboard');

  // Far apart, and far from anything seeded: each has to be outside the other's
  // delivery radius or the coverage check would let one serve the other's
  // customer and the isolation under test would never be exercised.
  const makeBranch = (suffix: string, latitude: number, longitude: number): unknown => ({
    name: { ar: `فرع اختبار ${suffix}`, en: `Harness Branch ${suffix}` },
    code: `${HARNESS_PREFIX}${runId}-${suffix.toLowerCase()}`,
    address: { ar: `شارع الاختبار ${suffix}`, en: `Harness Street ${suffix}` },
    city: { ar: `مدينة ${suffix}`, en: `Harness City ${suffix}` },
    phone: '+966110000000',
    coordinates: { latitude, longitude },
    deliveryRadiusMeters: 5000,
    deliveryFee: 1000,
    freeDeliveryThreshold: null,
    minimumOrderAmount: 0,
    preparationMinutes: 15,
    isActive: true,
    hours: allDay,
  });

  const createdA = await call('/branches', {
    method: 'POST',
    token: adminToken,
    body: makeBranch('A', 18.22, 42.5),
  });
  check('an admin creates Branch A', createdA.status === 201, createdA.body);
  if (createdA.status !== 201) {
    throw new Error(`Cannot verify isolation without a branch: ${JSON.stringify(createdA.body)}`);
  }
  const branchAId = createdA.body['id'] as string;
  created.branchIds.push(branchAId);

  const createdB = await call('/branches', {
    method: 'POST',
    token: adminToken,
    body: makeBranch('B', 19.5, 43.8),
  });
  check('and Branch B', createdB.status === 201, createdB.body);
  if (createdB.status !== 201) {
    throw new Error(
      `Cannot verify isolation without two branches: ${JSON.stringify(createdB.body)}`,
    );
  }
  const branchBId = createdB.body['id'] as string;
  created.branchIds.push(branchBId);

  check('they are two distinct branches', branchAId !== branchBId, { branchAId, branchBId });

  const duplicateCode = await call('/branches', {
    method: 'POST',
    token: adminToken,
    body: makeBranch('A', 18.22, 42.5),
  });
  check(
    'a second branch cannot take the first one\u2019s code',
    duplicateCode.status === 409,
    duplicateCode.body,
  );

  // No deploy, no migration, no restart happened between the POST above and the
  // read below. This is the whole claim of the brief in two requests.
  const publicList = await call('/branches');
  const publicIds = rows(publicList).map((row) => row['id']);
  check(
    'both are live for customers at once, with no deploy in between',
    publicIds.includes(branchAId) && publicIds.includes(branchBId),
    { status: publicList.status, count: publicIds.length },
  );

  const manageList = await call('/branches/manage', { token: adminToken });
  const manageIds = rows(manageList).map((row) => row['id']);
  check(
    'and the admin\u2019s own list shows them beside the seeded branches',
    manageIds.includes(branchAId) && manageIds.includes(branchBId) && manageIds.length > 2,
    { count: manageIds.length },
  );

  // Every active branch comes back, sorted by distance and each carrying whether
  // it actually reaches the point. That is deliberate rather than a leak: a list
  // filtered down to the branches that cover the customer would be empty outside
  // every catchment area, and the app could then only say "no branches" when
  // what is true is "none of these delivers to you".
  const nearA = await call('/branches/nearest?latitude=18.22&longitude=42.5');
  const near = rows(nearA);
  check(
    'a customer standing at Branch A is offered A first',
    near[0]?.['id'] === branchAId,
    near.slice(0, 2).map((row) => ({ id: row['id'], distance: row['distanceMeters'] })),
  );
  check(
    'and only A is marked as actually covering them',
    near.find((row) => row['id'] === branchAId)?.['withinCoverage'] === true &&
      near.find((row) => row['id'] === branchBId)?.['withinCoverage'] === false,
    near
      .filter((row) => row['id'] === branchAId || row['id'] === branchBId)
      .map((row) => ({ id: row['id'], withinCoverage: row['withinCoverage'] })),
  );

  /* ------------------------------------------------------------------- 2 -- */

  section('2. Each branch gets its own manager, pinned to it by the server');

  async function makeManager(
    label: string,
    branchId: string,
  ): Promise<{ id: string; token: string }> {
    const email = `${HARNESS_PREFIX}${runId}.manager.${label.toLowerCase()}@jackmarket.sa`;
    const res = await call('/users', {
      method: 'POST',
      token: adminToken,
      body: {
        role: 'branch_manager',
        fullName: `Harness Manager ${label}`,
        email,
        password: MANAGER_PASSWORD,
        branchId,
      },
    });
    check(`an admin appoints the manager of Branch ${label}`, res.status === 201, res.body);
    if (res.status !== 201) {
      throw new Error(`Cannot verify isolation without a manager: ${JSON.stringify(res.body)}`);
    }
    const id = res.body['id'] as string;
    created.userIds.push(id);
    check(
      `and that account is scoped to Branch ${label}, not to the system`,
      res.body['branchId'] === branchId && res.body['role'] === 'branch_manager',
      { branchId: res.body['branchId'], role: res.body['role'] },
    );
    return { id, token: await loginStaff(email, MANAGER_PASSWORD) };
  }

  const managerA = await makeManager('A', branchAId);
  const managerB = await makeManager('B', branchBId);

  // The branch on the session is read from the database on every request, so
  // this is the value every scope check below is settled against - not anything
  // the client sent.
  const meA = await call('/auth/me', { token: managerA.token });
  check(
    'the session itself carries the branch, resolved server-side',
    meA.body['branchId'] === branchAId,
    meA.body['branchId'],
  );

  const managerOpensBranch = await call('/branches', {
    method: 'POST',
    token: managerA.token,
    body: makeBranch('C', 20.5, 44.8),
  });
  check(
    'a branch manager cannot open a branch - that stays with the admin',
    managerOpensBranch.status === 403,
    managerOpensBranch.status,
  );

  const ownSettings = await call(`/branches/${branchAId}/settings`, {
    method: 'PATCH',
    token: managerA.token,
    body: { preparationMinutes: 25 },
  });
  check(
    'a manager may retune their own branch',
    ownSettings.status === 200 && ownSettings.body['preparationMinutes'] === 25,
    ownSettings.body,
  );

  const foreignSettings = await call(`/branches/${branchBId}/settings`, {
    method: 'PATCH',
    token: managerA.token,
    body: { preparationMinutes: 240 },
  });
  check(
    'and may not retune the other branch',
    foreignSettings.status === 403,
    foreignSettings.status,
  );

  const identityEdit = await call(`/branches/${branchAId}`, {
    method: 'PATCH',
    token: managerA.token,
    body: { isActive: false },
  });
  check(
    'nor close their own branch - existence is not an operational setting',
    identityEdit.status === 403,
    identityEdit.status,
  );

  const stillOpen = await call(`/branches/${branchAId}`);
  check(
    'so Branch A is still open',
    stillOpen.body['isActive'] === true,
    stillOpen.body['isActive'],
  );

  /* ------------------------------------------------------------------- 3 -- */

  section('3. The admin sees every branch; a manager sees one');

  const allStats = await call('/branches/stats', { token: adminToken });
  const allStatsIds = (allStats.body['branches'] as Array<Record<string, unknown>>).map(
    (row) => row['branchId'],
  );
  check(
    'an admin naming no branch gets all of them, including the two just opened',
    allStats.status === 200 && allStatsIds.includes(branchAId) && allStatsIds.includes(branchBId),
    { status: allStats.status, count: allStatsIds.length },
  );

  const adminOneBranch = await call(`/branches/stats?branchId=${branchBId}`, { token: adminToken });
  const adminOneIds = (adminOneBranch.body['branches'] as Array<Record<string, unknown>>).map(
    (row) => row['branchId'],
  );
  check(
    'an admin naming one gets exactly that one',
    adminOneIds.length === 1 && adminOneIds[0] === branchBId,
    adminOneIds,
  );

  const managerStats = await call('/branches/stats', { token: managerA.token });
  const managerStatsIds = (managerStats.body['branches'] as Array<Record<string, unknown>>).map(
    (row) => row['branchId'],
  );
  check(
    'a manager naming no branch gets their own, not every branch',
    managerStatsIds.length === 1 && managerStatsIds[0] === branchAId,
    managerStatsIds,
  );

  // Refused outright rather than quietly pinned. Both would keep the other
  // branch's figures secret, but a silent swap would let a manager believe they
  // were reading Branch B and act on numbers that were Branch A's - which is a
  // worse outcome than being told no.
  const managerAsksForOther = await call(`/branches/stats?branchId=${branchBId}`, {
    token: managerA.token,
  });
  check(
    'and asking for the other branch by id is refused, not silently swapped',
    managerAsksForOther.status === 403 &&
      managerAsksForOther.body['code'] === 'BRANCH_SCOPE_VIOLATION',
    managerAsksForOther.body,
  );

  /* ------------------------------------------------------------------- 4 -- */

  section('4. Both branches are stocked and staffed through the same endpoints');

  const product = await prisma.product.findFirstOrThrow({
    where: { isActive: true, deletedAt: null, basePrice: { gt: 0 } },
    select: { id: true, basePrice: true },
  });

  async function stock(label: string, branchId: string, managerToken: string): Promise<void> {
    const listed = await call('/products/branch-listing', {
      method: 'PUT',
      token: adminToken,
      body: {
        branchId,
        productId: product.id,
        price: null,
        lowStockThreshold: 5,
        isAvailable: true,
      },
    });
    check(`a product is put on Branch ${label}\u2019s shelf`, listed.status === 200, listed.status);

    // Through the ledger, not by writing a number: a brand-new branch's stock
    // has the same audit trail as an established one's.
    const restocked = await call('/inventory/adjust', {
      method: 'POST',
      token: managerToken,
      body: { branchId, productId: product.id, delta: 60, reason: 'restock', note: 'harness' },
    });
    check(
      `and Branch ${label}\u2019s own manager stocks it through the ledger`,
      restocked.status === 201 && restocked.body['quantityAfter'] === 60,
      restocked.body,
    );
  }

  await stock('A', branchAId, managerA.token);
  await stock('B', branchBId, managerB.token);

  const crossStock = await call('/inventory/adjust', {
    method: 'POST',
    token: managerA.token,
    body: { branchId: branchBId, productId: product.id, delta: -60, reason: 'damaged' },
  });
  check(
    'a manager cannot write off the other branch\u2019s stock',
    crossStock.status === 403,
    crossStock.status,
  );

  const ledger = await call(`/inventory/movements?branchId=${branchBId}`, {
    token: managerA.token,
  });
  check('nor read its ledger by naming it in the query', ledger.status === 403, ledger.body);

  const ownLedger = await call('/inventory/movements', { token: managerA.token });
  check(
    'while their own ledger reads back, and holds only their own branch',
    ownLedger.status === 200 &&
      rows(ownLedger).length > 0 &&
      rows(ownLedger).every((row) => row['branchId'] === branchAId),
    rows(ownLedger).map((row) => row['branchId']),
  );

  async function makeCourier(label: string, branchId: string, phone: string): Promise<string> {
    const res = await call('/couriers', {
      method: 'POST',
      token: adminToken,
      body: { branchId, name: `Harness Driver ${label}`, phone, vehicleType: 'motorcycle' },
    });
    check(`Branch ${label} gets a driver of its own`, res.status === 201, res.body);
    if (res.status !== 201) throw new Error(`Courier create failed: ${JSON.stringify(res.body)}`);
    const id = res.body['id'] as string;
    created.courierIds.push(id);
    return id;
  }

  // A Saudi mobile is +9665 followed by exactly eight digits, so the run marker
  // is trimmed to six and given a two-digit per-branch suffix.
  const phoneStem = runId.slice(-6);
  const phoneA = `+9665${phoneStem}11`;
  const phoneB = `+9665${phoneStem}22`;
  const courierA = await makeCourier('A', branchAId, phoneA);
  const courierB = await makeCourier('B', branchBId, phoneB);

  const rosterA = await call('/couriers', { token: managerA.token });
  const rosterAIds = rows(rosterA).map((row) => row['id']);
  check(
    'the roster a manager reads is their own branch\u2019s',
    rosterAIds.includes(courierA) && !rosterAIds.includes(courierB),
    { count: rosterAIds.length },
  );

  const rosterCross = await call(`/couriers?branchId=${branchBId}`, { token: managerA.token });
  check(
    'and naming the other branch in the query is refused',
    rosterCross.status === 403,
    rosterCross.body,
  );

  /* ------------------------------------------------------------------- 5 -- */

  section('5. A customer orders from a branch that did not exist an hour ago');

  const customerToken = await loginByOtp(CUSTOMER_PHONE);

  async function placeOrder(
    label: string,
    branchId: string,
    latitude: number,
    longitude: number,
  ): Promise<string> {
    const address = await call('/addresses', {
      method: 'POST',
      token: customerToken,
      body: {
        label: 'other',
        recipientName: `Harness ${label}`,
        recipientPhone: CUSTOMER_PHONE,
        city: `مدينة ${label}`,
        district: 'Central',
        street: 'Harness Street',
        coordinates: { latitude, longitude },
      },
    });
    check(
      `the new branch covers an address inside its radius (${label})`,
      address.status === 201,
      address.body,
    );
    if (address.status !== 201) throw new Error(`Address failed: ${JSON.stringify(address.body)}`);
    const addressId = address.body['id'] as string;
    created.addressIds.push(addressId);

    const scope = `?branchId=${branchId}`;
    await call(`/cart${scope}`, { method: 'DELETE', token: customerToken });
    const added = await call(`/cart/items${scope}`, {
      method: 'POST',
      token: customerToken,
      body: { productId: product.id, quantity: 2 },
    });
    check(`the catalogue serves a cart at Branch ${label}`, added.status === 201, added.status);

    const placed = await call('/orders/checkout', {
      method: 'POST',
      token: customerToken,
      idempotencyKey: randomUUID(),
      body: { branchId, fulfillmentType: 'delivery', addressId, paymentMethod: 'cod' },
    });
    check(`and checkout succeeds at Branch ${label}`, placed.status === 201, placed.body);
    if (placed.status !== 201) throw new Error(`Checkout failed: ${JSON.stringify(placed.body)}`);
    const id = placed.body['id'] as string;
    created.orderIds.push(id);
    return id;
  }

  const orderA = await placeOrder('A', branchAId, 18.221, 42.501);
  const orderB = await placeOrder('B', branchBId, 19.501, 43.801);

  const queueA = await call('/orders/manage', { token: managerA.token });
  const queueAIds = rows(queueA).map((row) => row['id']);
  check(
    'Branch A\u2019s manager sees Branch A\u2019s order',
    queueAIds.includes(orderA),
    queueAIds.length,
  );
  check(
    'and not Branch B\u2019s, which arrived in the same minute',
    !queueAIds.includes(orderB),
    queueAIds.length,
  );

  // A named 403 here, where a driver reaching another driver's order gets a 404.
  // The difference is deliberate. A driver's order ids are the one thing an
  // outside phone could try to enumerate, so that surface admits nothing; staff
  // are inside the business, order numbers get read out over the phone to them
  // daily, and "that one is Branch B's" is the answer that lets an employee
  // transfer the call instead of telling a customer their order does not exist.
  // Neither answer discloses a single field of the order itself.
  const crossRead = await call(`/orders/manage/${orderB}`, { token: managerA.token });
  check(
    'reading the other branch\u2019s order names the scope and discloses nothing',
    crossRead.status === 403 && crossRead.body['code'] === 'BRANCH_SCOPE_VIOLATION',
    crossRead.body,
  );
  check(
    'and carries no order data with the refusal',
    !Object.keys(crossRead.body).includes('status') || crossRead.body['orderNumber'] === undefined,
    Object.keys(crossRead.body),
  );

  const crossAct = await call(`/orders/manage/${orderB}/actions`, {
    method: 'POST',
    token: managerA.token,
    body: { action: 'accept' },
  });
  check('and acting on it is refused outright', crossAct.status === 403, crossAct.body);

  const stillPending = await call(`/orders/manage/${orderB}`, { token: managerB.token });
  check(
    'so Branch B\u2019s order is untouched, and its own manager still has it to accept',
    stillPending.status === 200 && stillPending.body['status'] === 'pending',
    stillPending.body['status'],
  );

  const crossQueryQueue = await call(`/orders/manage?branchId=${branchBId}`, {
    token: managerA.token,
  });
  check(
    'and naming it in the queue query is refused rather than narrowed',
    crossQueryQueue.status === 403,
    crossQueryQueue.body,
  );

  /* ------------------------------------------------------------------- 6 -- */

  section('6. Dispatch is branch-scoped too');

  for (const action of ['accept', 'start_preparing', 'mark_ready', 'request_store_delivery']) {
    const step = await call(`/orders/manage/${orderA}/actions`, {
      method: 'POST',
      token: managerA.token,
      body: { action },
    });
    if (step.status !== 200) throw new Error(`Step ${action} failed: ${JSON.stringify(step.body)}`);
  }

  const foreignDriver = await call(`/orders/manage/${orderA}/actions`, {
    method: 'POST',
    token: managerA.token,
    body: { action: 'mark_courier_assigned', courierId: courierB },
  });
  check(
    'the other branch\u2019s driver cannot be dispatched to this order',
    foreignDriver.status === 409 && foreignDriver.body['code'] === 'DRIVER_BRANCH_MISMATCH',
    foreignDriver.body,
  );

  const assignable = await call(`/orders/manage/${orderA}/assignable-couriers`, {
    token: managerA.token,
  });
  const assignableIds = rows(assignable).map((row) => row['id']);
  check(
    'and does not appear in the picker at all',
    assignableIds.includes(courierA) && !assignableIds.includes(courierB),
    assignableIds.length,
  );

  const dispatched = await call(`/orders/manage/${orderA}/actions`, {
    method: 'POST',
    token: managerA.token,
    body: { action: 'mark_courier_assigned', courierId: courierA },
  });
  check(
    'their own driver can',
    dispatched.status === 200 && dispatched.body['status'] === 'courier_assigned',
    dispatched.body['status'],
  );

  /* ------------------------------------------------------------------- 7 -- */

  section('7. A driver at Branch A cannot reach Branch B');

  const grant = await call(`/couriers/${courierA}/login`, {
    method: 'PATCH',
    token: adminToken,
    body: { enabled: true },
  });
  check('an admin grants Branch A\u2019s driver a login', grant.status === 200, grant.body);
  const driverUser = await prisma.courier.findUniqueOrThrow({
    where: { id: courierA },
    select: { userId: true },
  });
  if (driverUser.userId !== null) created.userIds.push(driverUser.userId);

  const driverToken = await loginByOtp(phoneA);

  const me = await call('/driver/me', { token: driverToken });
  check(
    'the driver\u2019s profile names Branch A, resolved from their session',
    me.status === 200 && me.body['branchId'] === branchAId,
    { status: me.status, branchId: me.body['branchId'] },
  );

  const myOrders = await call('/driver/orders', { token: driverToken });
  const myOrderIds = rows(myOrders).map((row) => row['id']);
  check('they see the order they were handed', myOrderIds.includes(orderA), myOrderIds.length);
  check('and nothing from Branch B', !myOrderIds.includes(orderB), myOrderIds.length);

  const foreignOrder = await call(`/driver/orders/${orderB}`, { token: driverToken });
  check(
    'the other branch\u2019s order reads as missing',
    foreignOrder.status === 404,
    foreignOrder.status,
  );

  const foreignOrderAction = await call(`/driver/orders/${orderB}/actions`, {
    method: 'POST',
    token: driverToken,
    body: { action: 'accept_assignment' },
  });
  check('and cannot be acted on', foreignOrderAction.status === 404, foreignOrderAction.status);

  const driverReadsRoster = await call(`/couriers?branchId=${branchBId}`, { token: driverToken });
  check(
    'a driver cannot read any branch\u2019s roster',
    driverReadsRoster.status === 403,
    driverReadsRoster.status,
  );

  const driverReadsQueue = await call('/orders/manage', { token: driverToken });
  check('nor the store queue', driverReadsQueue.status === 403, driverReadsQueue.status);

  const driverMovesStock = await call('/inventory/adjust', {
    method: 'POST',
    token: driverToken,
    body: { branchId: branchBId, productId: product.id, delta: -1, reason: 'damaged' },
  });
  check('nor move stock anywhere', driverMovesStock.status === 403, driverMovesStock.status);

  const driverEditsBranch = await call(`/branches/${branchBId}/settings`, {
    method: 'PATCH',
    token: driverToken,
    body: { preparationMinutes: 240 },
  });
  check('nor reconfigure a branch', driverEditsBranch.status === 403, driverEditsBranch.status);

  /* ------------------------------------------------------------------- 8 -- */

  section('8. Closing a branch takes it off the customer\u2019s list, not out of history');

  // Refused while a customer is still waiting on it. A branch is a tenant with
  // orders in flight, not a row: retiring it out from under an open order would
  // leave that order with nobody whose queue it appears in.
  const closeTooEarly = await call(`/branches/${branchBId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  check(
    'a branch with an order still in progress cannot be retired',
    closeTooEarly.status === 409 && closeTooEarly.body['code'] === 'CONCURRENT_MODIFICATION',
    closeTooEarly.body,
  );

  const cancelB = await call(`/orders/manage/${orderB}/actions`, {
    method: 'POST',
    token: adminToken,
    body: { action: 'cancel', reason: 'Multi-branch harness teardown' },
  });
  check('once its last order is settled', cancelB.status === 200, cancelB.body);

  const closed = await call(`/branches/${branchBId}`, { method: 'DELETE', token: adminToken });
  check('an admin closes Branch B', closed.status === 204, closed.status);

  const afterClose = await call('/branches');
  check(
    'and customers stop being offered it',
    !rows(afterClose).some((row) => row['id'] === branchBId),
    rows(afterClose).length,
  );

  // A retired branch leaves the admin's list too. The admin list is wider than
  // the customer's by one step only - it keeps branches that are *deactivated*,
  // which is a branch closed for the afternoon and still administered - and
  // retiring is the further, final step. What survives is the history, asserted
  // next, which is the reason the row was never deleted.
  const stillAdministrable = await call('/branches/manage', { token: adminToken });
  check(
    'and it leaves the admin\u2019s working list as well',
    !rows(stillAdministrable).some((row) => row['id'] === branchBId),
    rows(stillAdministrable).length,
  );

  const retired = await prisma.branch.findUniqueOrThrow({
    where: { id: branchBId },
    select: { deletedAt: true, isActive: true },
  });
  check(
    'but the row itself survives, retired rather than removed',
    retired.deletedAt !== null && !retired.isActive,
    retired,
  );

  const orderBSurvives = await call(`/orders/manage/${orderB}`, { token: adminToken });
  check(
    'and the order it took is still readable',
    orderBSurvives.status === 200 && orderBSurvives.body['branchId'] === branchBId,
    orderBSurvives.status,
  );

  /* ------------------------------------------------------------- teardown -- */

  // Through the API, so the courier is released by the code that normally
  // releases them rather than by a delete that leaves them `busy`.
  await call(`/orders/manage/${orderA}/actions`, {
    method: 'POST',
    token: managerA.token,
    body: { action: 'cancel', reason: 'Multi-branch harness teardown' },
  });

  const freed = await prisma.courier.findMany({
    where: { id: { in: [courierA, courierB] } },
    select: { availability: true },
  });
  check(
    'cancelling hands both drivers back to the pool',
    freed.every((row) => row.availability !== 'busy'),
    freed,
  );

  await cleanup(adminToken);

  console.log(`\n${String(passed)} passed, ${String(failed)} failed`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch(async (error: unknown) => {
    console.error('verify:multi-branch crashed:', error);
    process.exitCode = 1;
    try {
      await cleanup(await loginStaff(ADMIN_EMAIL));
    } catch (cleanupError: unknown) {
      console.error('Could not clean up harness rows:', cleanupError);
    }
  })
  .finally(() => void prisma.$disconnect());
