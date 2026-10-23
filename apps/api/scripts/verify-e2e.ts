/**
 * The thirty-step journey from the brief, walked once, in order, against a
 * running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:e2e
 *
 * The other harnesses in this directory each prove one surface deeply. This one
 * proves that the surfaces join up: one order, one customer, one branch, one
 * driver, and every step taken by the actor who would really take it, with the
 * session that actor would really hold. Nothing here is set up by writing to the
 * database - the only direct reads are the ones that check the server wrote what
 * it said it wrote, and the only direct write is planting an OTP hash, because
 * the API refuses to tell anybody a code.
 *
 * Each of the thirty steps is numbered as the brief numbers it, so a failure
 * names the step that broke rather than a route. Where a step is a thing a
 * client does rather than a request - "GPS starts", "navigation" - it is tested
 * as the observable the client depends on: that an upload is accepted and the
 * window is open, that the tracking read carries a route and not a gap for the
 * app to fill with an estimate of its own.
 */
import { PrismaClient } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
// The seeded admin's password, and the one this harness sets on the branch
// managers it creates. Both come from the environment so that a run against any
// database other than a freshly seeded local one does not need the file edited;
// the literals are the local seed defaults and are kept only so that
// `pnpm db:deploy && pnpm db:seed && verify:e2e` still works with no setup.
// Neither value is ever logged - `check` prints status codes, never request
// bodies that carry a password.
//
// `||` rather than `??` on purpose: `.env.example` ships both of these blank,
// so a copied `.env` sets them to the empty string. An empty password means
// "not configured", not a password to try and be refused with.
const STAFF_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe!2026';
const MANAGER_PASSWORD = process.env.VERIFY_MANAGER_PASSWORD || 'HarnessPass!2026';
const CUSTOMER_PHONE = '+966512345601';
const OTP_CODE = '123456';

/** Everything this harness mints carries it, so an aborted run can be swept. */
const HARNESS_PREFIX = 'harness-e2e-';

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

function step(number: number, title: string): void {
  console.log(`\n${String(number)}. ${title}`);
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`);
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

async function loginStaff(email: string, password = STAFF_PASSWORD): Promise<string> {
  const res = await call('/auth/staff/login', { method: 'POST', body: { email, password } });
  if (res.status !== 200) {
    throw new Error(`Staff login failed for ${email}: ${JSON.stringify(res.body)}`);
  }
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/**
 * A driver or customer signs in with a real OTP, through the real endpoints.
 *
 * The stored hash is rewritten with the application's own HMAC because the API -
 * correctly - never returns the code to anybody, including this script.
 */
async function loginByOtp(phone: string): Promise<{ token: string; userId: string }> {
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
  return {
    token: (verify.body['tokens'] as { accessToken: string }).accessToken,
    userId: (verify.body['user'] as { id: string }).id,
  };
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

/** Removes what this run made, in foreign-key order. */
async function cleanup(adminToken: string | null): Promise<void> {
  if (adminToken !== null) {
    for (const branchId of created.branchIds) {
      await call(`/branches/${branchId}`, { method: 'DELETE', token: adminToken });
    }
  }

  const orderIds = created.orderIds;
  if (orderIds.length > 0) {
    const payments = await prisma.payment.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    if (payments.length > 0) {
      await prisma.paymentWebhookEvent.deleteMany({
        where: { paymentId: { in: payments.map((row) => row.id) } },
      });
    }
    await prisma.codCollection.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.deliveryLocation.deleteMany({
      where: { delivery: { orderId: { in: orderIds } } },
    });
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
    await prisma.notification.deleteMany({ where: { userId: { in: created.userIds } } });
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
  created.orderIds = (
    await prisma.order.findMany({
      where: { branchId: { in: created.branchIds } },
      select: { id: true },
    })
  ).map((row) => row.id);
  const staleCouriers = await prisma.courier.findMany({
    where: { branchId: { in: created.branchIds } },
    select: { id: true, userId: true },
  });
  created.courierIds = staleCouriers.map((row) => row.id);
  for (const row of staleCouriers) {
    if (row.userId !== null) created.userIds.push(row.userId);
  }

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
  console.log(`Walking the thirty-step journey against ${BASE}\n`);
  await sweepPreviousRuns();

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const runId = String(Date.now()).slice(-7);

  /* ------------------------------------------------------------- fixture -- */

  section('fixture: a branch nobody else is serving');

  const branchCreated = await call('/branches', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'فرع الرحلة الكاملة', en: 'Harness E2E Branch' },
      code: `${HARNESS_PREFIX}${runId}`,
      address: { ar: 'شارع الرحلة', en: 'Harness E2E Street' },
      city: { ar: 'مدينة الرحلة', en: 'Harness E2E City' },
      phone: '+966110000000',
      // Far from the seeded branches, so no other branch's radius covers the
      // address below and the order cannot wander out of this fixture.
      coordinates: { latitude: 19.21, longitude: 42.44 },
      deliveryRadiusMeters: 5000,
      deliveryFee: 1000,
      freeDeliveryThreshold: null,
      minimumOrderAmount: 0,
      preparationMinutes: 15,
      isActive: true,
      hours: allDay,
    },
  });
  check('a branch is opened for the run', branchCreated.status === 201, branchCreated.body);
  if (branchCreated.status !== 201) {
    throw new Error(
      `Cannot walk the journey without a branch: ${JSON.stringify(branchCreated.body)}`,
    );
  }
  const branchId = branchCreated.body['id'] as string;
  created.branchIds.push(branchId);

  const managerEmail = `${HARNESS_PREFIX}${runId}.manager@jackmarket.sa`;
  const managerCreated = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      role: 'branch_manager',
      fullName: 'Harness E2E Manager',
      email: managerEmail,
      password: MANAGER_PASSWORD,
      branchId,
    },
  });
  check('with an employee behind the counter', managerCreated.status === 201, managerCreated.body);
  if (managerCreated.status !== 201) {
    throw new Error(
      `Cannot walk the journey without staff: ${JSON.stringify(managerCreated.body)}`,
    );
  }
  created.userIds.push(managerCreated.body['id'] as string);
  const employeeToken = await loginStaff(managerEmail, MANAGER_PASSWORD);

  const product = await prisma.product.findFirstOrThrow({
    where: { isActive: true, deletedAt: null, basePrice: { gt: 0 } },
    select: { id: true, basePrice: true, nameAr: true },
  });

  const listed = await call('/products/branch-listing', {
    method: 'PUT',
    token: adminToken,
    body: { branchId, productId: product.id, price: null, lowStockThreshold: 5, isAvailable: true },
  });
  check('and a product on the shelf', listed.status === 200, listed.body);

  const restocked = await call('/inventory/adjust', {
    method: 'POST',
    token: adminToken,
    body: { branchId, productId: product.id, delta: 50, reason: 'restock', note: 'harness' },
  });
  check('with stock to sell', restocked.status === 201, restocked.body);

  const driverPhone = `+9665${runId.slice(-6)}01`;
  const courierCreated = await call('/couriers', {
    method: 'POST',
    token: adminToken,
    body: {
      branchId,
      name: 'Harness E2E Driver',
      phone: driverPhone,
      vehicleType: 'motorcycle',
    },
  });
  check('and a driver on the roster', courierCreated.status === 201, courierCreated.body);
  if (courierCreated.status !== 201) {
    throw new Error(
      `Cannot walk the journey without a driver: ${JSON.stringify(courierCreated.body)}`,
    );
  }
  const courierId = courierCreated.body['id'] as string;
  created.courierIds.push(courierId);

  const grant = await call(`/couriers/${courierId}/login`, {
    method: 'PATCH',
    token: adminToken,
    body: { enabled: true },
  });
  check('who is given an app login', grant.status === 200, grant.body);
  const courierRow = await prisma.courier.findUniqueOrThrow({
    where: { id: courierId },
    select: { userId: true },
  });
  if (courierRow.userId !== null) created.userIds.push(courierRow.userId);
  const driverUserId = courierRow.userId ?? '';

  /* ------------------------------------------------------- customer 1-5 -- */

  step(1, 'The customer signs in');

  const customer = await loginByOtp(CUSTOMER_PHONE);
  const customerToken = customer.token;
  const me = await call('/auth/me', { token: customerToken });
  check('the session is a customer session', me.body['role'] === 'customer', me.body['role']);
  check('and names the account that signed in', me.body['id'] === customer.userId, me.body['id']);

  step(2, 'The customer browses the branch');

  const browse = await call(`/products?branchId=${branchId}`, { token: customerToken });
  check('the catalogue answers for this branch', browse.status === 200, browse.status);
  const browseItems = (browse.body['items'] ?? []) as Array<{ id: string; price?: number }>;
  const onShelf = browseItems.find((row) => row.id === product.id);
  check('and offers the product that was stocked', onShelf !== undefined, {
    found: browseItems.length,
  });
  // The price the customer is shown comes from the shelf, not from the client.
  check('priced by the server', onShelf?.price === product.basePrice, {
    shown: onShelf?.price,
    shelf: product.basePrice,
  });

  step(3, 'The customer adds products to the cart');

  const scope = `?branchId=${branchId}`;
  await call(`/cart${scope}`, { method: 'DELETE', token: customerToken });
  const added = await call(`/cart/items${scope}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: product.id, quantity: 2 },
  });
  check('two units go into the cart', added.status === 201, added.body);

  const cart = await call(`/cart${scope}`, { token: customerToken });
  // The cart carries no total: the fee, the VAT and the discount are checkout's
  // to compute, and a cart that pre-announced them would be a second place for
  // the figures to be wrong. What it does carry is the subtotal it priced.
  check('and the cart prices them itself', cart.body['subtotal'] === product.basePrice * 2, {
    subtotal: cart.body['subtotal'],
    expected: product.basePrice * 2,
  });
  check('counting two units on one line', cart.body['unitCount'] === 2, cart.body['unitCount']);
  check('with nothing blocking checkout', cart.body['hasIssues'] === false, cart.body['hasIssues']);

  step(4, 'The customer checks out');

  const addressCreated = await call('/addresses', {
    method: 'POST',
    token: customerToken,
    body: {
      label: 'home',
      recipientName: 'Harness E2E',
      recipientPhone: CUSTOMER_PHONE,
      city: 'مدينة الرحلة',
      district: 'Central',
      street: 'Harness E2E Street',
      coordinates: { latitude: 19.211, longitude: 42.441 },
    },
  });
  check(
    'an address inside the radius is saved',
    addressCreated.status === 201,
    addressCreated.body,
  );
  if (addressCreated.status !== 201) {
    throw new Error(`Address failed: ${JSON.stringify(addressCreated.body)}`);
  }
  const addressId = addressCreated.body['id'] as string;
  created.addressIds.push(addressId);

  step(5, 'The order is created');

  const placed = await call('/orders/checkout', {
    method: 'POST',
    token: customerToken,
    idempotencyKey: randomUUID(),
    body: { branchId, fulfillmentType: 'delivery', addressId, paymentMethod: 'cod' },
  });
  check('checkout creates the order', placed.status === 201, placed.body);
  if (placed.status !== 201) throw new Error(`Checkout failed: ${JSON.stringify(placed.body)}`);
  const orderId = placed.body['id'] as string;
  created.orderIds.push(orderId);

  const totals = placed.body['totals'] as {
    subtotal: number;
    deliveryFee: number;
    vatAmount: number;
    total: number;
  };
  check('it opens as pending', placed.body['status'] === 'pending', placed.body['status']);
  check('with an order number the server minted', typeof placed.body['orderNumber'] === 'string');
  check(
    'the line items are priced from the shelf',
    totals.subtotal === product.basePrice * 2,
    totals,
  );
  check(
    "and the branch's delivery fee is applied",
    totals.deliveryFee === 1000,
    totals.deliveryFee,
  );
  // The whole money pipeline in integers: a total that does not equal the parts
  // means something was computed in floats somewhere.
  check(
    'the total is exactly the parts it is made of',
    totals.total === totals.subtotal + totals.deliveryFee,
    totals,
  );
  const storedOrder = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      total: true,
      subtotal: true,
      vatAmount: true,
      deliveryFee: true,
      paymentStatus: true,
    },
  });
  check(
    'and the database agrees with what the customer was shown',
    storedOrder.total === totals.total,
    {
      stored: storedOrder.total,
      shown: totals.total,
    },
  );
  check(
    'a cash order is not paid yet',
    storedOrder.paymentStatus === 'pending',
    storedOrder.paymentStatus,
  );

  /* ------------------------------------------------------- employee 6-10 -- */

  step(6, 'The employee receives the order');

  const queue = await call(`/orders/manage?branchId=${branchId}&status=pending`, {
    token: employeeToken,
  });
  const queued = (queue.body['items'] ?? []) as Array<{ id: string }>;
  check(
    'it is in the branch queue',
    queued.some((row) => row.id === orderId),
    {
      status: queue.status,
      count: queued.length,
    },
  );

  const offered = await call(`/orders/manage/${orderId}/actions`, { token: employeeToken });
  const offeredActions = (offered.body['items'] ?? []) as string[];
  check(
    'and the only moves offered are the legal ones',
    offeredActions.includes('accept') && !offeredActions.includes('mark_ready'),
    offeredActions,
  );

  step(7, 'The employee accepts it');

  const accept = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'accept' },
  });
  check('the order is confirmed', accept.status === 200 && accept.body['status'] === 'confirmed', {
    status: accept.status,
    orderStatus: accept.body['status'],
  });

  step(8, 'The employee starts preparing');

  const prepare = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'start_preparing' },
  });
  check('the kitchen is on it', prepare.status === 200 && prepare.body['status'] === 'preparing', {
    status: prepare.status,
    orderStatus: prepare.body['status'],
  });
  // Out of order on purpose: a client that sends the step after next must be
  // refused by the server, not merely hidden from in the dashboard.
  const skipAhead = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'request_store_delivery' },
  });
  check(
    'and a client cannot skip the step it has not done',
    skipAhead.status === 409 && skipAhead.body['code'] === 'ILLEGAL_STATUS_TRANSITION',
    { status: skipAhead.status, code: skipAhead.body['code'] },
  );

  step(9, 'The employee marks it ready');

  const ready = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'mark_ready' },
  });
  check('the order is ready', ready.status === 200 && ready.body['status'] === 'ready', {
    status: ready.status,
    orderStatus: ready.body['status'],
  });

  const requested = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'request_store_delivery' },
  });
  check(
    'and is handed to dispatch',
    requested.status === 200 && requested.body['status'] === 'delivery_requested',
    { status: requested.status, orderStatus: requested.body['status'] },
  );

  step(10, 'The employee assigns the driver');

  // The picker returns the whole roster, each row carrying the verdict from the
  // same rule the assignment itself will run. A driver off shift is therefore
  // listed and refused, with the reason on the row - a dispatcher staring at an
  // empty list learns nothing, and one who is told "not on shift" knows to call.
  type Candidate = { id: string; canAssign: boolean; reasonCode: string | null };
  const beforeShift = await call(`/orders/manage/${orderId}/assignable-couriers`, {
    token: employeeToken,
  });
  const offShift = ((beforeShift.body['items'] ?? []) as Candidate[]).find(
    (row) => row.id === courierId,
  );
  check('a driver who is off shift is still shown to the dispatcher', offShift !== undefined, {
    status: beforeShift.status,
  });
  check('but cannot be picked', offShift?.canAssign === false, offShift);
  check(
    'and the row says why',
    offShift?.reasonCode === 'DRIVER_UNAVAILABLE',
    offShift?.reasonCode,
  );

  const driver = await loginByOtp(driverPhone);
  const driverToken = driver.token;
  const onShift = await call('/driver/me/availability', {
    method: 'PATCH',
    token: driverToken,
    body: { action: 'go_online' },
  });
  check('the driver goes on shift from their own app', onShift.status === 200, onShift.body);

  const assignable = await call(`/orders/manage/${orderId}/assignable-couriers`, {
    token: employeeToken,
  });
  const candidate = ((assignable.body['items'] ?? []) as Candidate[]).find(
    (row) => row.id === courierId,
  );
  check('and is then pickable', candidate?.canAssign === true, candidate);
  check('with nothing left to explain', candidate?.reasonCode === null, candidate?.reasonCode);

  const assigned = await call(`/orders/manage/${orderId}/assign`, {
    method: 'POST',
    token: employeeToken,
    body: { courierId },
  });
  check(
    'the assignment takes',
    assigned.status === 200 && assigned.body['status'] === 'courier_assigned',
    { status: assigned.status, orderStatus: assigned.body['status'] },
  );

  /* --------------------------------------------------------- driver 11-20 -- */

  step(11, 'The driver receives the push');

  // The notification row is the push. Whether FCM delivered it is FCM's
  // business; what the system owes is exactly one record, addressed to the
  // driver this order went to, keyed so a retry cannot double it.
  const pushes = await prisma.notification.findMany({
    where: { dedupeKey: `order_assigned:${orderId}:${courierId}` },
    select: { userId: true, type: true },
  });
  check('exactly one notification was raised', pushes.length === 1, pushes.length);
  check('addressed to the driver it is about', pushes[0]?.userId === driverUserId, {
    to: pushes[0]?.userId,
    driver: driverUserId,
  });

  const inbox = await call('/notifications', { token: driverToken });
  const inboxItems = (inbox.body['items'] ?? []) as Array<{
    type: string;
    data: Record<string, string> | null;
  }>;
  const jobPush = inboxItems.find((row) => row.data?.['orderId'] === orderId);
  check("and the driver's own inbox shows it", jobPush !== undefined, {
    status: inbox.status,
    count: inboxItems.length,
  });
  check('as an assignment', jobPush?.type === 'order_assigned', jobPush?.type);

  const jobs = await call('/driver/orders', { token: driverToken });
  const jobItems = (jobs.body['items'] ?? []) as Array<{ id: string }>;
  check(
    'the job is on the driver’s screen',
    jobItems.some((row) => row.id === orderId),
    { status: jobs.status, count: jobItems.length },
  );

  step(12, 'The driver accepts');

  const driverAct = async (body: Record<string, unknown>): Promise<Res> =>
    call(`/driver/orders/${orderId}/actions`, { method: 'POST', token: driverToken, body });

  const acceptJob = await driverAct({ action: 'accept_assignment' });
  check(
    'the acceptance is recorded',
    (acceptJob.status === 200 || acceptJob.status === 201) &&
      acceptJob.body['status'] === 'driver_accepted',
    { status: acceptJob.status, orderStatus: acceptJob.body['status'] },
  );

  step(13, 'The driver reaches the store');

  const atStore = await driverAct({ action: 'mark_at_store' });
  check(
    'the branch can see they have arrived',
    (atStore.status === 200 || atStore.status === 201) &&
      atStore.body['status'] === 'driver_at_store',
    { status: atStore.status, orderStatus: atStore.body['status'] },
  );

  step(14, 'The driver picks the order up');

  const pickedUp = await driverAct({ action: 'mark_picked_up' });
  check(
    'the handover from the branch is stamped',
    (pickedUp.status === 200 || pickedUp.status === 201) && pickedUp.body['status'] === 'picked_up',
    { status: pickedUp.status, orderStatus: pickedUp.body['status'] },
  );

  step(15, 'The driver starts the delivery');

  const outForDelivery = await driverAct({ action: 'mark_out_for_delivery' });
  check(
    'the order is on the road',
    (outForDelivery.status === 200 || outForDelivery.status === 201) &&
      outForDelivery.body['status'] === 'out_for_delivery',
    { status: outForDelivery.status, orderStatus: outForDelivery.body['status'] },
  );

  step(16, 'GPS starts');

  const fix = (at: Date, latitude: number, longitude: number): Record<string, unknown> => ({
    latitude,
    longitude,
    accuracy: 8,
    speed: 7.5,
    heading: 180,
    recordedAt: at.toISOString(),
  });

  const firstFix = new Date();
  const upload = await call(`/driver/orders/${orderId}/location`, {
    method: 'POST',
    token: driverToken,
    body: { fixes: [fix(firstFix, 19.215, 42.445)] },
  });
  check(
    'the first fix is accepted and the window is open',
    upload.status === 201 &&
      upload.body['accepted'] === 1 &&
      upload.body['trackingActive'] === true,
    upload.body,
  );

  const leg = await prisma.delivery.findFirstOrThrow({
    where: { orderId },
    select: { id: true, lastLatitude: true, lastLocationAt: true, courierId: true },
  });
  check('and it is stored against this driver’s leg', leg.courierId === courierId, leg.courierId);
  check('with the position the phone sent', Number(leg.lastLatitude) === 19.215, leg.lastLatitude);

  step(17, 'Navigation');

  const navigating = await call(`/orders/${orderId}/tracking`, { token: driverToken });
  const route = navigating.body['route'] as
    { available: boolean; reason?: string; route?: unknown } | undefined;
  check('the driver’s map has a destination', navigating.body['destination'] !== null, {
    status: navigating.status,
    destination: navigating.body['destination'],
  });
  // Always a discriminated result, never an absent field: a client that cannot
  // be told "we could not price this journey" would fill the gap with an
  // estimate of its own. On this machine there is no routing provider
  // configured, so the honest answer is `not_configured` - and the point of the
  // assertion is that the shape is the same either way.
  check('and a route result rather than a gap', typeof route?.available === 'boolean', route);
  check(
    'which either carries a route or says why it does not',
    route?.available === true ? route.route !== undefined : typeof route?.reason === 'string',
    route,
  );

  // A second fix, a minute down the road. This is what the customer's screen
  // means by movement, and it has to land before the window closes.
  const secondFix = new Date(firstFix.getTime() + 60_000);
  const moved = await call(`/driver/orders/${orderId}/location`, {
    method: 'POST',
    token: driverToken,
    body: { fixes: [fix(secondFix, 19.213, 42.443)] },
  });
  check(
    'the driver moves and the newer fix is taken',
    moved.status === 201 && moved.body['accepted'] === 1,
    moved.body,
  );
  const movedLeg = await prisma.delivery.findFirstOrThrow({
    where: { orderId },
    select: { lastLatitude: true },
  });
  check(
    'and the last-known position follows them',
    Number(movedLeg.lastLatitude) === 19.213,
    movedLeg.lastLatitude,
  );

  step(18, 'The driver arrives');

  const arrived = await driverAct({ action: 'mark_arrived' });
  check(
    'the order is at the door',
    (arrived.status === 200 || arrived.status === 201) && arrived.body['status'] === 'arrived',
    { status: arrived.status, orderStatus: arrived.body['status'] },
  );
  // The driver's own view of the order must not carry the code they are about to
  // be read: it is the customer's half of the handshake.
  const driverView = await call(`/driver/orders/${orderId}`, { token: driverToken });
  check(
    'the driver is not shown the code they must be told',
    driverView.body['deliveryCode'] === undefined || driverView.body['deliveryCode'] === null,
    driverView.body['deliveryCode'],
  );

  step(19, 'The OTP at the door');

  const customerOrder = await call(`/orders/${orderId}`, { token: customerToken });
  const deliveryCode = customerOrder.body['deliveryCode'];
  check('the customer is shown a four-digit code', /^\d{4}$/.test(String(deliveryCode)), {
    type: typeof deliveryCode,
  });

  const wrongCode = String((Number(deliveryCode) + 1) % 10_000).padStart(4, '0');
  const wrongAttempt = await driverAct({ action: 'mark_delivered', deliveryCode: wrongCode });
  check(
    'a wrong code is refused',
    wrongAttempt.status === 400 && wrongAttempt.body['code'] === 'OTP_INVALID',
    { status: wrongAttempt.status, code: wrongAttempt.body['code'] },
  );
  check(
    'and the order stays where it was',
    (await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } }))
      .status === 'arrived',
  );

  step(20, 'The driver completes the delivery');

  const delivered = await driverAct({
    action: 'mark_delivered',
    deliveryCode: String(deliveryCode),
  });
  check(
    'the right code closes the order',
    (delivered.status === 200 || delivered.status === 201) &&
      delivered.body['status'] === 'delivered',
    { status: delivered.status, orderStatus: delivered.body['status'] },
  );

  const closedLeg = await prisma.delivery.findFirstOrThrow({
    where: { orderId },
    select: { deliveredAt: true, verifiedAt: true, driverEarning: true, codCollectedAmount: true },
  });
  check('with a handover time', closedLeg.deliveredAt !== null, closedLeg.deliveredAt);
  check('witnessed by the code', closedLeg.verifiedAt !== null, closedLeg.verifiedAt);
  check(
    'and a driver fee the server computed',
    (closedLeg.driverEarning ?? 0) > 0,
    closedLeg.driverEarning,
  );

  const cash = await prisma.codCollection.findMany({
    where: { orderId },
    select: { expectedAmount: true, collectedAmount: true, settlementId: true, status: true },
  });
  check('the cash the driver took is one debt', cash.length === 1, cash.length);
  check('for the order total, to the halala', cash[0]?.collectedAmount === storedOrder.total, {
    collected: cash[0]?.collectedAmount,
    expected: cash[0]?.expectedAmount,
    total: storedOrder.total,
  });
  check(
    'and the driver handed over what the order said',
    cash[0]?.expectedAmount === cash[0]?.collectedAmount,
    cash[0],
  );
  check('not yet settled', cash[0]?.settlementId === null, {
    settlementId: cash[0]?.settlementId,
    status: cash[0]?.status,
  });
  // Delivered is not paid. The money is in the driver's pocket until finance
  // says otherwise, and conflating the two is how cash goes missing.
  const afterDelivery = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { paymentStatus: true, deliveredAt: true },
  });
  check(
    'and delivering cash does not quietly mark the order paid',
    afterDelivery.paymentStatus !== 'paid',
    afterDelivery.paymentStatus,
  );

  /* ------------------------------------------------------ customer 21-25 -- */

  // Read after the fact rather than during, because the window is closed now and
  // the trail is what the customer's screen was rendering from while it was open.

  step(21, 'The customer saw the live driver');

  const trail = await prisma.deliveryLocation.findMany({
    where: { deliveryId: leg.id },
    orderBy: { recordedAt: 'asc' },
    select: { latitude: true, recordedAt: true },
  });
  check('the driver’s positions were recorded', trail.length >= 1, trail.length);

  step(22, 'The customer saw movement');

  // A second fix, uploaded while the window was open, is what "movement" means:
  // two points, ordered, with the newer one winning the last-known position.
  check(
    'the trail holds more than one point by the end of the journey',
    trail.length >= 2,
    trail.length,
  );
  const ordered = trail.every(
    (row, index) =>
      index === 0 || row.recordedAt >= (trail[index - 1]?.recordedAt ?? row.recordedAt),
  );
  check('and they are in the order they were taken', ordered);

  step(23, 'The customer received the arrival update');

  // The key carries the arrival instant as well as the order, because a driver
  // who arrives, leaves to find the right building and arrives again has
  // genuinely arrived twice and the customer should be told twice.
  const arrivalPush = await prisma.notification.count({
    where: { dedupeKey: { startsWith: `driver_arrived:${orderId}:` }, userId: customer.userId },
  });
  check('one arrival notification, to the customer', arrivalPush === 1, arrivalPush);

  step(24, 'The customer received the completion');

  const donePush = await prisma.notification.count({
    where: { dedupeKey: `order_delivered:${orderId}`, userId: customer.userId },
  });
  check('one completion notification, to the customer', donePush === 1, donePush);

  step(25, 'Tracking stops');

  const afterTracking = await call(`/orders/${orderId}/tracking`, { token: customerToken });
  check('the server says the window is closed', afterTracking.body['isTracking'] === false, {
    status: afterTracking.status,
    isTracking: afterTracking.body['isTracking'],
  });
  // Not merely a flag: the last position is withheld as well, so a client that
  // ignored the flag still has nothing to draw.
  check(
    'and sends no position to draw',
    afterTracking.body['location'] === null,
    afterTracking.body['location'],
  );

  const lateFix = await call(`/driver/orders/${orderId}/location`, {
    method: 'POST',
    token: driverToken,
    body: { fixes: [fix(new Date(), 19.22, 42.45)] },
  });
  check(
    'a phone still sampling is told to stop, not refused',
    lateFix.status === 201 && lateFix.body['trackingActive'] === false,
    lateFix.body,
  );
  check('and nothing it sent was stored', lateFix.body['accepted'] === 0, lateFix.body['accepted']);

  /* ------------------------------------------------------ employee 26-28 -- */

  step(26, 'The employee saw the live driver');

  const staffTracking = await call(`/orders/${orderId}/tracking`, { token: employeeToken });
  check(
    'the branch reads the same tracking record',
    staffTracking.status === 200,
    staffTracking.status,
  );
  check(
    'and is told the same thing the customer was',
    staffTracking.body['isTracking'] === false,
    staffTracking.body['isTracking'],
  );

  step(27, 'The employee sees the delivery status');

  const history = await call(`/orders/manage/${orderId}/history`, { token: employeeToken });
  const events = (history.body['items'] ?? []) as Array<{ toStatus: string; actorRole?: string }>;
  const walked = events.map((row) => row.toStatus);
  const expected = [
    'confirmed',
    'preparing',
    'ready',
    'delivery_requested',
    'courier_assigned',
    'driver_accepted',
    'driver_at_store',
    'picked_up',
    'out_for_delivery',
    'arrived',
    'delivered',
  ];
  check(
    'every step of the journey is on the audit trail',
    expected.every((status) => walked.includes(status)),
    { walked },
  );
  // The refused step must leave no trace: an audit trail that records attempts
  // as if they happened is worse than one that records nothing.
  check(
    'and the step that was refused is not',
    walked.filter((status) => status === 'delivery_requested').length === 1,
    walked.filter((status) => status === 'delivery_requested').length,
  );
  check(
    'each event names who made it',
    events.every((row) => typeof row.actorRole === 'string' && row.actorRole.length > 0),
    events.map((row) => row.actorRole),
  );

  step(28, 'The employee sees the completion');

  const delivery = await call(`/orders/manage?branchId=${branchId}&status=delivered`, {
    token: employeeToken,
  });
  const deliveredList = (delivery.body['items'] ?? []) as Array<{ id: string }>;
  check(
    'the order is in the delivered list',
    deliveredList.some((row) => row.id === orderId),
    { status: delivery.status, count: deliveredList.length },
  );

  const detail = await call(`/orders/manage/${orderId}`, { token: employeeToken });
  const detailDelivery = detail.body['delivery'] as {
    courierName?: string;
    deliveredAt?: string | null;
  } | null;
  check('with the driver who delivered it', detailDelivery?.courierName === 'Harness E2E Driver', {
    courierName: detailDelivery?.courierName,
  });
  check('and when', typeof detailDelivery?.deliveredAt === 'string', detailDelivery?.deliveredAt);

  /* --------------------------------------------------------- admin 29-30 -- */

  step(29, 'The admin sees authorised statistics');

  const stats = await call(`/orders/manage/stats?branchId=${branchId}`, { token: adminToken });
  check('the figures answer for the admin', stats.status === 200, stats.status);

  const financeReport = await call(`/finance/report?branchId=${branchId}`, { token: adminToken });
  check('the finance report answers too', financeReport.status === 200, financeReport.status);

  // The one number on this page that must be exactly right: the cash the branch
  // is owed by its drivers.
  // `collected` is the outstanding state: cash the driver has taken and the
  // branch has not yet counted in. There is no `pending` - the row does not
  // exist until the money changes hands.
  const collections = await call(`/finance/collections?branchId=${branchId}&status=collected`, {
    token: adminToken,
  });
  const pendingCash = (collections.body['items'] ?? []) as Array<{
    orderId: string;
    collectedAmount: number;
    expectedAmount: number;
    variance: number;
    settlementId: string | null;
  }>;
  const thisOrder = pendingCash.find((row) => row.orderId === orderId);
  check('the delivery’s cash is outstanding against the driver', thisOrder !== undefined, {
    status: collections.status,
    count: pendingCash.length,
  });
  check(
    'for the amount the customer actually owed',
    thisOrder?.collectedAmount === storedOrder.total,
    { reported: thisOrder?.collectedAmount, total: storedOrder.total },
  );
  check('with no variance to chase', thisOrder?.variance === 0, thisOrder?.variance);
  check('and nothing settled yet', thisOrder?.settlementId === null, thisOrder?.settlementId);

  // A branch manager may *read* the roster of their own branch - that is the one
  // documented exception in `UsersController`. What they may not do is mint a
  // credential, and that is the boundary worth asserting: everything that
  // changes an account stays with an admin.
  const employeeMintsAnAccount = await call('/users', {
    method: 'POST',
    token: employeeToken,
    body: {
      role: 'admin',
      fullName: 'Harness Escalation',
      email: `${HARNESS_PREFIX}${runId}.escalation@jackmarket.sa`,
      password: MANAGER_PASSWORD,
    },
  });
  check(
    'and an employee cannot mint an account in the admin’s place',
    employeeMintsAnAccount.status === 403,
    { status: employeeMintsAnAccount.status, code: employeeMintsAnAccount.body['code'] },
  );
  check(
    'so no account was created',
    (await prisma.user.count({
      where: { email: `${HARNESS_PREFIX}${runId}.escalation@jackmarket.sa` },
    })) === 0,
  );

  step(30, 'The admin sees branch data');

  const branches = await call('/branches', { token: adminToken });
  const branchList = (branches.body['items'] ?? []) as Array<{ id: string }>;
  check(
    'the branch opened for this run is listed',
    branchList.some((row) => row.id === branchId),
    { status: branches.status, count: branchList.length },
  );

  const branchDetail = await call(`/branches/${branchId}`, { token: adminToken });
  check('and readable in detail', branchDetail.status === 200, branchDetail.status);
  check(
    'with the delivery fee the order was charged',
    branchDetail.body['deliveryFee'] === totals.deliveryFee,
    { branch: branchDetail.body['deliveryFee'], charged: totals.deliveryFee },
  );

  const scopedToOther = await call('/orders/manage?branchId=' + branchId, { token: adminToken });
  check('an admin reads any branch’s orders', scopedToOther.status === 200, scopedToOther.status);

  /* ----------------------------------------------------------------- end -- */

  section('the journey left one coherent trail');

  const finalOrder = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { status: true, deliveredAt: true, cancelledAt: true },
  });
  check('the order ends delivered', finalOrder.status === 'delivered', finalOrder.status);
  check('with a delivery time', finalOrder.deliveredAt !== null, finalOrder.deliveredAt);
  check('and no cancellation', finalOrder.cancelledAt === null, finalOrder.cancelledAt);

  const legs = await prisma.delivery.count({ where: { orderId } });
  check('one delivery leg, not two', legs === 1, legs);

  const shelf = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId, productId: product.id },
    select: { stockQuantity: true },
  });
  check(
    'the two units left the shelf exactly once',
    shelf.stockQuantity === 48,
    shelf.stockQuantity,
  );

  const freed = await prisma.courier.findUniqueOrThrow({
    where: { id: courierId },
    select: { availability: true },
  });
  check('and the driver is back in the pool', freed.availability === 'online', freed.availability);

  await cleanup(adminToken);
  console.log(`\n${String(passed)} passed, ${String(failed)} failed`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
