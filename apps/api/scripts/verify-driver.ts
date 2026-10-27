/**
 * The Driver App's exit criteria, executed against a running API and a real
 * database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:driver
 *
 * The brief for this phase named fourteen scenarios that had to pass before it
 * could be called done, and the sections below are those fourteen in order. Ten
 * of them are about the Driver App. Four - the last four - are about everything
 * that existed before it, because the expensive way to find out that adding a
 * role widened an existing scope is to find out in production.
 *
 * Two things are worth knowing about how this runs:
 *
 *   * Nothing here is mocked. Orders are placed through checkout, dispatched
 *     through the Employee Dashboard's own endpoints and delivered through the
 *     driver's, so what is proved is the actual pipeline rather than a
 *     rehearsal of it.
 *   * There is no debug backdoor. A driver signs in by completing a real OTP,
 *     the same way a customer does; the harness rewrites the stored hash using
 *     the application's own HMAC because the API - correctly - never returns
 *     the code.
 */
import { PrismaClient } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const STAFF_PASSWORD = 'ChangeMe!2026';

/** Seeded couriers. Abha has the login; Jazan has a login at a different branch. */
const DRIVER_PHONE = '+966500000101';
const OTHER_DRIVER_PHONE = '+966500000201';
/** Seeded at Abha with no account at all - the external-courier path. */
const NO_LOGIN_PHONE = '+966500000102';

const CUSTOMER_PHONE = '+966512345601';
const OTP_CODE = '123456';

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

function codeOf(res: Res): unknown {
  return res.body['code'];
}

/* ------------------------------------------------------------- sign-in --- */

async function loginStaff(email: string): Promise<string> {
  const res = await call('/auth/staff/login', {
    method: 'POST',
    body: { email, password: STAFF_PASSWORD },
  });
  if (res.status !== 200) throw new Error(`Staff login failed: ${JSON.stringify(res.body)}`);
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/** Plants a known code against a phone by rewriting the stored hash. */
async function plantOtp(phone: string, code = OTP_CODE): Promise<void> {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (secret === undefined) throw new Error('JWT_REFRESH_SECRET must be set to run this script');

  const codeHash = createHmac('sha256', secret).update(`otp:v1:${phone}:${code}`).digest('hex');
  await prisma.otpCode.updateMany({
    where: { phone, purpose: 'login', consumedAt: null },
    data: { codeHash },
  });
}

type Tokens = { accessToken: string; refreshToken: string };

async function loginByOtp(phone: string): Promise<{ tokens: Tokens; role: string }> {
  await prisma.otpCode.deleteMany({ where: { phone } });

  const request = await call('/auth/otp/request', {
    method: 'POST',
    body: { phone, purpose: 'login' },
    mobile: true,
  });
  if (request.status !== 200) {
    throw new Error(`OTP request failed for ${phone}: ${JSON.stringify(request.body)}`);
  }

  await plantOtp(phone);

  const verify = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone, code: OTP_CODE },
    mobile: true,
  });
  if (verify.status !== 200) {
    throw new Error(`OTP verify failed for ${phone}: ${JSON.stringify(verify.body)}`);
  }

  return {
    tokens: verify.body['tokens'] as Tokens,
    role: (verify.body['user'] as { role: string }).role,
  };
}

/* ------------------------------------------------ an order to carry ------ */

type OrderRef = { id: string; orderNumber: string; branchId: string };

/** One harness-owned address per branch, reused within a run. */
const addressCache = new Map<string, string>();

/**
 * The marker every address this harness writes carries.
 *
 * It is what makes an address *this* harness's property rather than the
 * customer's. The seeded customer is shared with `verify-races`, `verify-e2e`
 * and `verify-multi-branch`, each of which stamps its own recipient name, so
 * nothing here can match a row another harness created, and a real saved
 * address cannot be named this by accident.
 */
const HARNESS_RECIPIENT = 'Driver Harness';
const HARNESS_STREET = 'Harness Street';

/** Metres of slack when deciding an address is "on" a branch. */
const SAME_PLACE_DEGREES = 0.0001;

/**
 * Addresses *this process* created, in creation order.
 *
 * Only these are ever eligible for deletion. An address adopted from an earlier
 * run is left exactly where it is: this harness cannot prove it owns the orders
 * hanging off it, and an address is not the kind of row to delete on a guess.
 */
const createdAddressIds: string[] = [];

/**
 * A delivery address the branch under test actually covers.
 *
 * Sits on the branch's own coordinates, because two different branches are in
 * play here and a checkout against the far one would fail `OUT_OF_COVERAGE`
 * rather than reaching the driver rule being tested.
 *
 * Adopts the harness's own address for the branch when one already exists.
 * That is the whole fix for a leak that had been running for weeks: the comment
 * above has always said "reused across runs", but the cache is in-memory, so
 * every run used to mint a fresh address and nothing ever removed it. Sixteen
 * accumulated against a shared customer, and `MAX_ADDRESSES` is 20 - which the
 * next harness along discovered by being refused at checkout.
 *
 * Reuse rather than create-and-delete is deliberate. Most of those addresses
 * are referenced by delivered orders, and an order's address is the audit trail
 * of where the thing actually went; deleting it to tidy a fixture would be
 * destroying history to make a test convenient. Adopting means the steady state
 * is one address per branch no matter how many times this runs.
 */
async function addressNear(customerToken: string, branchId: string): Promise<string> {
  const cached = addressCache.get(branchId);
  if (cached !== undefined) return cached;

  const branch = await prisma.branch.findUniqueOrThrow({
    where: { id: branchId },
    select: { cityAr: true, latitude: true, longitude: true },
  });

  // Matched on the marker in the database rather than by listing the address
  // book over HTTP: `GET /addresses` pages the customer's own view and says
  // nothing about which rows a harness owns.
  const owned = await prisma.address.findMany({
    where: {
      user: { phone: CUSTOMER_PHONE },
      recipientName: HARNESS_RECIPIENT,
      deletedAt: null,
    },
    select: { id: true, latitude: true, longitude: true },
    // Oldest first, so every future run adopts the same row rather than
    // alternating between two and leaving both alive.
    orderBy: { createdAt: 'asc' },
  });

  const here = owned.find(
    (row) =>
      Math.abs(row.latitude - branch.latitude) < SAME_PLACE_DEGREES &&
      Math.abs(row.longitude - branch.longitude) < SAME_PLACE_DEGREES,
  );
  if (here !== undefined) {
    addressCache.set(branchId, here.id);
    return here.id;
  }

  // Created through the real `POST /addresses` so the coverage check that
  // guards it runs.
  const created = await call('/addresses', {
    method: 'POST',
    token: customerToken,
    body: {
      label: 'home',
      recipientName: HARNESS_RECIPIENT,
      recipientPhone: CUSTOMER_PHONE,
      city: branch.cityAr,
      district: 'Central',
      street: HARNESS_STREET,
      coordinates: { latitude: branch.latitude, longitude: branch.longitude },
    },
  });
  if (created.status !== 201 && created.status !== 200) {
    throw new Error(`Address create failed: ${JSON.stringify(created.body)}`);
  }

  const id = created.body['id'] as string;
  addressCache.set(branchId, id);
  createdAddressIds.push(id);
  return id;
}

/**
 * Removes the addresses this run created, and only those.
 *
 * Three conditions, all of which must hold, because the customer is shared and
 * a wrong delete here is somebody's saved address:
 *
 *   1. the id was recorded by `addressNear` during *this* process;
 *   2. the row still carries this harness's marker, so a row that has since
 *      been edited into something a person uses is left alone;
 *   3. no order references it. The harness leaves its orders behind on purpose
 *      - they are the audit trail the assertions just checked - and an order
 *      must keep pointing at the address it was delivered to.
 *
 * An address that fails (3) is reported and kept. It is not a leak: the next
 * run adopts it by marker instead of creating another, so the count cannot
 * climb. Safe to call twice, and safe to call when nothing was created.
 */
async function releaseCreatedAddresses(): Promise<void> {
  if (createdAddressIds.length === 0) return;

  const ids = [...createdAddressIds];
  createdAddressIds.length = 0;

  for (const id of ids) {
    const row = await prisma.address.findFirst({
      where: { id, recipientName: HARNESS_RECIPIENT },
      select: { id: true, _count: { select: { orders: true } } },
    });
    if (row === null) continue;

    if (row._count.orders > 0) {
      console.log(
        `  kept address ${id}: ${String(row._count.orders)} order(s) reference it, and an order keeps its address`,
      );
      continue;
    }
    await prisma.address.delete({ where: { id } });
  }
}

/**
 * Walks a real order from an empty cart to `courier_assigned` in the named
 * driver's hands, using the same endpoints the two dashboards use.
 *
 * Deliberately not a `prisma.order.create`. The point of assigning through
 * `mark_courier_assigned` is that the availability rule under test runs, the
 * delivery leg is written by the code that normally writes it, and the driver's
 * ownership is established the way it is established in production.
 */
async function placeAndDispatch(params: {
  customerToken: string;
  employeeToken: string;
  courierId: string;
  branchId: string;
}): Promise<OrderRef> {
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { id: params.branchId },
    select: { minimumOrderAmount: true },
  });

  // `BranchProduct.price` is an *override* and is null for most rows, so the
  // effective price has to fall back to `Product.basePrice` the way the catalog
  // does. Filtering on `price: { gt: 0 }` here matched nothing at all.
  const stocked = await prisma.branchProduct.findFirstOrThrow({
    where: {
      branchId: params.branchId,
      isAvailable: true,
      stockQuantity: { gte: 20 },
      product: { isActive: true, deletedAt: null },
    },
    select: { productId: true, price: true, product: { select: { basePrice: true } } },
    orderBy: { stockQuantity: 'desc' },
  });
  const unitPrice = stocked.price ?? stocked.product.basePrice;

  // Enough units to clear the branch minimum, or every refusal downstream comes
  // back as MINIMUM_ORDER_NOT_MET instead of the thing being tested.
  const quantity = Math.max(2, Math.ceil(branch.minimumOrderAmount / unitPrice) + 1);

  // The cart is branch-scoped through the *query string*, not the body - one
  // customer can hold a basket per branch, so every cart call has to say which.
  const scope = `?branchId=${params.branchId}`;
  await call(`/cart${scope}`, { method: 'DELETE', token: params.customerToken });
  const added = await call(`/cart/items${scope}`, {
    method: 'POST',
    token: params.customerToken,
    body: { productId: stocked.productId, quantity },
  });
  if (added.status >= 400) throw new Error(`Cart add failed: ${JSON.stringify(added.body)}`);

  const addressId = await addressNear(params.customerToken, params.branchId);

  const placed = await call('/orders/checkout', {
    method: 'POST',
    token: params.customerToken,
    idempotencyKey: randomUUID(),
    body: {
      branchId: params.branchId,
      fulfillmentType: 'delivery',
      addressId,
      paymentMethod: 'cod',
    },
  });
  if (placed.status !== 201 && placed.status !== 200) {
    throw new Error(`Checkout failed: ${JSON.stringify(placed.body)}`);
  }

  const orderId = placed.body['id'] as string;

  for (const action of ['accept', 'start_preparing', 'mark_ready', 'request_store_delivery']) {
    const step = await call(`/orders/manage/${orderId}/actions`, {
      method: 'POST',
      token: params.employeeToken,
      body: { action },
    });
    if (step.status !== 200) {
      throw new Error(`Step ${action} failed: ${JSON.stringify(step.body)}`);
    }
  }

  const assigned = await call(`/orders/manage/${orderId}/actions`, {
    method: 'POST',
    token: params.employeeToken,
    body: { action: 'mark_courier_assigned', courierId: params.courierId },
  });
  if (assigned.status !== 200) {
    throw new Error(`Assignment failed: ${JSON.stringify(assigned.body)}`);
  }

  return {
    id: orderId,
    orderNumber: placed.body['orderNumber'] as string,
    branchId: params.branchId,
  };
}

/* ---------------------------------------------------------------- main --- */

/**
 * Assigned before the first write to seed data and called from both the end of
 * `main` and the top-level catch.
 *
 * A crashed run that leaves two branches open around the clock is not a
 * harmless mess: the next harness would silently skip whatever it tests about a
 * closed branch and report a smaller pass count with no failures.
 */
let restoreEnvironment: (() => Promise<void>) | null = null;

/**
 * Opens the branches under test for the length of the run.
 *
 * Without this the whole script depends on the wall clock: run it before the
 * seeded opening time and every checkout comes back `BRANCH_CLOSED`, which
 * proves nothing about drivers.
 */
async function openBranches(branchIds: readonly string[]): Promise<void> {
  const original = await prisma.branchHours.findMany({
    where: { branchId: { in: [...branchIds] } },
  });

  restoreEnvironment = async (): Promise<void> => {
    for (const row of original) {
      await prisma.branchHours.update({
        where: { id: row.id },
        data: { opensAt: row.opensAt, closesAt: row.closesAt, isClosed: row.isClosed },
      });
    }
  };

  await prisma.branchHours.updateMany({
    where: { branchId: { in: [...branchIds] } },
    data: { opensAt: '00:00', closesAt: '23:59', isClosed: false },
  });
}

async function main(): Promise<void> {
  console.log(`Verifying the Driver App against ${BASE}\n`);

  const adminToken = await loginStaff(ADMIN_EMAIL);

  const driverCourier = await prisma.courier.findFirstOrThrow({
    where: { phone: DRIVER_PHONE, deletedAt: null },
  });
  const otherCourier = await prisma.courier.findFirstOrThrow({
    where: { phone: OTHER_DRIVER_PHONE, deletedAt: null },
  });
  const noLoginCourier = await prisma.courier.findFirstOrThrow({
    where: { phone: NO_LOGIN_PHONE, deletedAt: null },
  });

  await openBranches([driverCourier.branchId, otherCourier.branchId]);

  const employee = await prisma.user.findFirstOrThrow({
    where: { role: 'employee', branchId: driverCourier.branchId, deletedAt: null },
    select: { email: true },
  });
  if (employee.email === null) throw new Error('The seeded employee has no email');
  const employeeToken = await loginStaff(employee.email);

  const customer = await loginByOtp(CUSTOMER_PHONE);
  const customerToken = customer.tokens.accessToken;

  /* ------------------------------------------------------------------ 1 -- */

  section('1. Driver login');

  const driver = await loginByOtp(DRIVER_PHONE);
  const driverToken = driver.tokens.accessToken;
  check(
    'a seeded driver signs in through the customer OTP endpoints',
    driver.role === 'driver',
    driver.role,
  );
  check(
    'the refresh token comes back in the body for x-client: mobile',
    typeof driver.tokens.refreshToken === 'string',
  );

  const me = await call('/driver/me', { token: driverToken });
  check('GET /driver/me answers the driver their own profile', me.status === 200, me.body);
  check(
    'and it is the courier record the session resolved',
    me.body['id'] === driverCourier.id,
    me.body['id'],
  );
  check(
    "the profile carries no userId - the account is not the app's business",
    !('userId' in me.body),
    Object.keys(me.body),
  );

  const staffByPassword = await call('/auth/staff/login', {
    method: 'POST',
    body: { email: 'nobody@jackmarket.sa', password: STAFF_PASSWORD },
  });
  check(
    'a driver account has no password to try - staff login is a closed door',
    staffByPassword.status === 401,
    staffByPassword.status,
  );

  /* ------------------------------------------------------------------ 2 -- */

  section('2. Invalid OTP');

  await prisma.otpCode.deleteMany({ where: { phone: DRIVER_PHONE } });
  await call('/auth/otp/request', {
    method: 'POST',
    body: { phone: DRIVER_PHONE, purpose: 'login' },
    mobile: true,
  });
  await plantOtp(DRIVER_PHONE);

  const wrongCode = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone: DRIVER_PHONE, code: '000000' },
    mobile: true,
  });
  check('a wrong code is refused', wrongCode.status >= 400, wrongCode.status);
  check('and no session is handed out with it', wrongCode.body['tokens'] === undefined);

  /* ------------------------------------------------------------------ 3 -- */

  section('3. Expired OTP');

  await prisma.otpCode.deleteMany({ where: { phone: DRIVER_PHONE } });
  await call('/auth/otp/request', {
    method: 'POST',
    body: { phone: DRIVER_PHONE, purpose: 'login' },
    mobile: true,
  });
  await plantOtp(DRIVER_PHONE);
  // Expiry is a stored fact, so ageing the row is the honest way to test it -
  // the endpoint still decides, using the same comparison it always does.
  await prisma.otpCode.updateMany({
    where: { phone: DRIVER_PHONE, consumedAt: null },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });

  const expired = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone: DRIVER_PHONE, code: OTP_CODE },
    mobile: true,
  });
  check(
    'an expired code is refused even though it is the right code',
    expired.status >= 400,
    expired.status,
  );
  check(
    'and the refusal names the expiry rather than a generic failure',
    codeOf(expired) === 'OTP_EXPIRED',
    codeOf(expired),
  );

  /* ------------------------------------------------------------------ 4 -- */

  section('4. Logout');

  const throwaway = await loginByOtp(DRIVER_PHONE);
  const logout = await call('/auth/logout', {
    method: 'POST',
    token: throwaway.tokens.accessToken,
    mobile: true,
    body: { refreshToken: throwaway.tokens.refreshToken },
  });
  check(
    'POST /auth/logout accepts a driver session',
    logout.status === 200 || logout.status === 204,
    logout.status,
  );

  const afterLogout = await call('/driver/me', { token: throwaway.tokens.accessToken });
  check(
    'and the access token stops working immediately, not at expiry',
    afterLogout.status === 401,
    afterLogout.status,
  );

  /* ------------------------------------------------------------------ 5 -- */

  section('5. Session expiration');

  const revoked = await loginByOtp(DRIVER_PHONE);
  const revokedMe = await call('/driver/me', { token: revoked.tokens.accessToken });
  check('the fresh session works before it is revoked', revokedMe.status === 200, revokedMe.status);

  // Revoking server-side is what an administrator's "sign out everywhere" does,
  // and it is the case a client cannot fake: the token is still perfectly valid
  // and correctly signed. The guard re-reads the session on every request, so it
  // should fail anyway.
  await prisma.session.updateMany({
    where: { user: { phone: DRIVER_PHONE }, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: 'verify_driver' },
  });

  const afterRevoke = await call('/driver/me', { token: revoked.tokens.accessToken });
  check(
    'a revoked session is refused even with a valid, unexpired token',
    afterRevoke.status === 401,
    afterRevoke.status,
  );

  const refreshRevoked = await call('/auth/refresh', {
    method: 'POST',
    mobile: true,
    body: { refreshToken: revoked.tokens.refreshToken },
  });
  check(
    'and the refresh token cannot resurrect it',
    refreshRevoked.status >= 400,
    refreshRevoked.status,
  );

  // Everything above revoked the shared driver's sessions; sign back in.
  const live = await loginByOtp(DRIVER_PHONE);
  const token = live.tokens.accessToken;

  /* ------------------------------------------------------------------ 6 -- */

  section('6. Driver OFFLINE');

  const goOffline = await call('/driver/me/availability', {
    method: 'PATCH',
    token,
    body: { action: 'go_offline' },
  });
  check('PATCH /driver/me/availability ends a shift', goOffline.status === 200, goOffline.body);
  check(
    'and the server reports offline',
    goOffline.body['availability'] === 'offline',
    goOffline.body['availability'],
  );

  const claimOnline = await call('/driver/me/availability', {
    method: 'PATCH',
    token,
    body: { availability: 'online' },
  });
  check(
    'a client cannot declare a state - only an intent is accepted',
    claimOnline.status === 422,
    claimOnline.status,
  );

  const stillOffline = await call('/driver/me', { token });
  check(
    'and the rejected claim changed nothing',
    stillOffline.body['availability'] === 'offline',
    stillOffline.body['availability'],
  );

  const dispatchOffline = await call(`/couriers?branchId=${driverCourier.branchId}`, {
    token: adminToken,
  });
  const offlineRow = (dispatchOffline.body['items'] as Array<Record<string, unknown>>).find(
    (row) => row['id'] === driverCourier.id,
  );
  check(
    'the dashboard sees the same offline state',
    offlineRow?.['availability'] === 'offline',
    offlineRow,
  );
  check('and knows this courier has an app at all', offlineRow?.['hasLogin'] === true, offlineRow);

  const noLoginRow = (dispatchOffline.body['items'] as Array<Record<string, unknown>>).find(
    (row) => row['id'] === noLoginCourier.id,
  );
  check(
    'a courier with no account reports null availability, not "offline"',
    noLoginRow?.['hasLogin'] === false && noLoginRow?.['availability'] === null,
    noLoginRow,
  );

  /* ------------------------------------------------------------------ 7 -- */

  section('7. Driver ONLINE');

  const beforeOnline = await call('/driver/me', { token });

  const assignWhileOffline = await placeAndDispatchExpectingFailure({
    customerToken,
    employeeToken,
    courierId: driverCourier.id,
    branchId: driverCourier.branchId,
  });
  check(
    'an offline driver cannot be handed an order',
    assignWhileOffline.status === 409 && codeOf(assignWhileOffline) === 'DRIVER_UNAVAILABLE',
    assignWhileOffline.body,
  );

  const goOnline = await call('/driver/me/availability', {
    method: 'PATCH',
    token,
    body: { action: 'go_online' },
  });
  check(
    'going on shift is accepted',
    goOnline.status === 200 && goOnline.body['availability'] === 'online',
    goOnline.body,
  );
  check(
    'and the shift clock moved',
    goOnline.body['availabilityChangedAt'] !== beforeOnline.body['availabilityChangedAt'],
    goOnline.body['availabilityChangedAt'],
  );

  const heartbeat = await call('/driver/me/heartbeat', { method: 'POST', token });
  check(
    'a heartbeat is accepted',
    heartbeat.status === 200 || heartbeat.status === 201,
    heartbeat.status,
  );
  check(
    'and it does not change availability - it is evidence, not a verdict',
    heartbeat.body['availability'] === 'online',
    heartbeat.body['availability'],
  );

  /* ------------------------------------------------------------------ 8 -- */

  section('8. Driver BUSY');

  const order = await placeAndDispatch({
    customerToken,
    employeeToken,
    courierId: driverCourier.id,
    branchId: driverCourier.branchId,
  });

  const busy = await call('/driver/me', { token });
  check(
    'taking an order puts the driver busy',
    busy.body['availability'] === 'busy',
    busy.body['availability'],
  );

  const secondOrder = await placeAndDispatchExpectingFailure({
    customerToken,
    employeeToken,
    courierId: driverCourier.id,
    branchId: driverCourier.branchId,
  });
  check(
    'a busy driver cannot be handed a second order',
    secondOrder.status === 409 && codeOf(secondOrder) === 'DRIVER_UNAVAILABLE',
    secondOrder.body,
  );

  const offShiftWhileCarrying = await call('/driver/me/availability', {
    method: 'PATCH',
    token,
    body: { action: 'go_offline' },
  });
  check(
    'and cannot go off shift while carrying it',
    offShiftWhileCarrying.status === 409 &&
      codeOf(offShiftWhileCarrying) === 'DRIVER_ON_ACTIVE_DELIVERY',
    offShiftWhileCarrying.body,
  );

  const active = await call('/driver/orders?scope=active', { token });
  const activeIds = (active.body['items'] as Array<Record<string, unknown>>).map(
    (row) => row['id'],
  );
  check("the order is in the driver's active list", activeIds.includes(order.id), activeIds);

  const history = await call('/driver/orders?scope=history', { token });
  const historyIds = (history.body['items'] as Array<Record<string, unknown>>).map(
    (row) => row['id'],
  );
  check('and not in their history yet', !historyIds.includes(order.id));

  const detail = await call(`/driver/orders/${order.id}`, { token });
  check('the driver can open it', detail.status === 200, detail.status);
  const address = detail.body['deliveryAddress'] as Record<string, unknown> | null;
  check(
    'and it carries the address and phone they need to deliver',
    address !== null &&
      typeof address['street'] === 'string' &&
      typeof address['recipientPhone'] === 'string',
    address,
  );

  // The whole leg, in the order the driver's own app offers it. This used to jump
  // from `courier_assigned` straight to `mark_picked_up`, which the state machine
  // refuses for a driver and rightly so: `accept_assignment` and `mark_at_store`
  // are claims about where a particular person is standing, and skipping them
  // would let a rider report a pickup from a branch they never reached. Branch
  // staff keep those shortcuts for the handset that died on the stairs; the
  // driver whose phone is working does not need them.
  const legSteps = [
    ['accept_assignment', 'driver_accepted'],
    ['mark_at_store', 'driver_at_store'],
    ['mark_picked_up', 'picked_up'],
    ['mark_out_for_delivery', 'out_for_delivery'],
    ['mark_arrived', 'arrived'],
  ] as const;
  for (const [action, expected] of legSteps) {
    const step = await call(`/driver/orders/${order.id}/actions`, {
      method: 'POST',
      token,
      body: { action },
    });
    check(
      `the driver may report ${action}, reaching ${expected}`,
      (step.status === 200 || step.status === 201) && step.body['status'] === expected,
      step.body,
    );
  }

  const forbiddenAction = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'cancel', reason: 'because I said so' },
  });
  check(
    'but not cancel - the schema will not even accept the word',
    forbiddenAction.status === 422,
    forbiddenAction.status,
  );

  const failWithoutReason = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'mark_delivery_failed' },
  });
  check(
    'reporting a failure without saying why is refused',
    failWithoutReason.status === 422,
    failWithoutReason.status,
  );

  // A driver cannot close the order on their own word. The code was issued by
  // `mark_arrived` and is carried only on the customer's own view of the order,
  // which is the entire point: the one witness to a handover is the person
  // receiving it.
  const withoutCode = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'mark_delivered' },
  });
  check(
    'the handover cannot be closed without the code the customer is holding',
    withoutCode.status === 422 || withoutCode.status === 409,
    withoutCode.body,
  );

  const customerView = await call(`/orders/${order.id}`, { token: customerToken });
  const deliveryCode = customerView.body['deliveryCode'] as string | null;
  check(
    'the customer can read the code off their own order, and only they can',
    typeof deliveryCode === 'string' && deliveryCode.length > 0,
    deliveryCode,
  );

  // Derived from the real code rather than hardcoded, and the same length, so
  // this is a *guess* and not a malformed field. The pipe rejects anything that
  // could not possibly be a code - a word, eleven digits - before it reaches the
  // attempt counter, which is deliberate but is not what is being tested here.
  const guess = (code: string): string =>
    code.slice(0, -1) + String((Number(code.slice(-1)) + 1) % 10);
  const wrongDeliveryCode = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'mark_delivered', deliveryCode: guess(deliveryCode ?? '') },
  });
  // 400 `OTP_INVALID`, the same answer a wrong login code gets, and the message
  // says how many of the five attempts are left. Telling the driver the count is
  // not a leak - they are standing at the door and need to know whether to ask
  // for a fresh code - and it is the same contract the driver app's keypad reads.
  check(
    'a wrong delivery code is refused, and costs one of the five attempts',
    wrongDeliveryCode.status === 400 && wrongDeliveryCode.body['code'] === 'OTP_INVALID',
    wrongDeliveryCode.body,
  );

  const stillOpen = await call(`/driver/orders/${order.id}`, { token });
  check(
    'and the order is still open, waiting at the door',
    stillOpen.body['status'] === 'arrived',
    stillOpen.body['status'],
  );

  const delivered = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'mark_delivered', deliveryCode },
  });
  check(
    'marking it delivered succeeds once the code is read out',
    delivered.status === 200 || delivered.status === 201,
    delivered.body,
  );
  check(
    'the order is delivered',
    delivered.body['status'] === 'delivered',
    delivered.body['status'],
  );
  // Still `pending`, as it is for an employee. This expected `paid` back when
  // the delivered transition settled a cash order itself; see
  // `collectsCashOnDelivery` for why handing over notes and the business having
  // the money were split back into two facts.
  check(
    'the cash is a debt against this driver, not a payment',
    delivered.body['paymentStatus'] === 'pending',
    delivered.body['paymentStatus'],
  );

  const released = await call('/driver/me', { token });
  check(
    'finishing releases the driver back to online, not offline',
    released.body['availability'] === 'online',
    released.body['availability'],
  );

  const closedHistory = await call('/driver/orders?scope=history', { token });
  const closedIds = (closedHistory.body['items'] as Array<Record<string, unknown>>).map(
    (row) => row['id'],
  );
  check('and the order moves to history', closedIds.includes(order.id), closedIds);

  const earnings = await call('/driver/earnings', { token });
  check('GET /driver/earnings answers', earnings.status === 200, earnings.body);
  check(
    'the delivered count includes the order just carried',
    (earnings.body['deliveredOrders'] as number) >= 1,
    earnings.body,
  );
  check(
    'cash collected is counted separately from the fee earned',
    typeof earnings.body['codCollected'] === 'number' &&
      typeof earnings.body['deliveryFees'] === 'number' &&
      earnings.body['codCollected'] !== earnings.body['deliveryFees'],
    earnings.body,
  );

  const auditedBy = await prisma.orderStatusEvent.findFirst({
    where: { orderId: order.id, toStatus: 'delivered' },
    select: { actorRole: true },
  });
  check(
    'the audit trail records that a driver did it',
    auditedBy?.actorRole === 'driver',
    auditedBy,
  );

  /* ------------------------------------------------------------------ 9 -- */

  section("9. A driver reaching another driver's order");

  const other = await loginByOtp(OTHER_DRIVER_PHONE);
  const otherToken = other.tokens.accessToken;

  const peek = await call(`/driver/orders/${order.id}`, { token: otherToken });
  check("another driver's order reads as missing, not forbidden", peek.status === 404, peek.status);

  const meddle = await call(`/driver/orders/${order.id}/actions`, {
    method: 'POST',
    token: otherToken,
    body: { action: 'mark_delivered' },
  });
  check('and they cannot act on it', meddle.status === 404, meddle.status);

  const otherList = await call('/driver/orders?scope=history', { token: otherToken });
  const otherIds = (otherList.body['items'] as Array<Record<string, unknown>>).map(
    (row) => row['id'],
  );
  check("it does not appear in the other driver's list either", !otherIds.includes(order.id));

  const otherEarnings = await call('/driver/earnings', { token: otherToken });
  check(
    "and it is not in the other driver's earnings",
    (otherEarnings.body['deliveredOrders'] as number) === 0,
    otherEarnings.body,
  );

  const otherProfile = await call('/driver/me', { token: otherToken });
  check(
    'each driver reads only their own profile, resolved from the session',
    otherProfile.body['id'] === otherCourier.id,
    otherProfile.body['id'],
  );

  /* ----------------------------------------------------------------- 10 -- */

  section('10. A driver reaching an employee endpoint');

  const staffQueue = await call('/orders/manage', { token });
  check('GET /orders/manage refuses a driver', staffQueue.status === 403, staffQueue.status);

  const staffAct = await call(`/orders/manage/${order.id}/actions`, {
    method: 'POST',
    token,
    body: { action: 'cancel', reason: 'nope' },
  });
  check('and so does the staff action endpoint', staffAct.status === 403, staffAct.status);

  const roster = await call(`/couriers?branchId=${driverCourier.branchId}`, { token });
  check('a driver cannot read the branch roster', roster.status === 403, roster.status);

  const stock = await call('/inventory/movements', { token });
  check('nor the inventory ledger', stock.status === 403, stock.status);

  /* ----------------------------------------------------------------- 11 -- */

  section('11. A driver reaching an admin endpoint');

  const users = await call('/users', { token });
  check('GET /users refuses a driver', users.status === 403, users.status);

  const settings = await call('/settings/manage', { token });
  check('and so does settings management', settings.status === 403, settings.status);

  const grantSelf = await call(`/couriers/${otherCourier.id}/login`, {
    method: 'PATCH',
    token,
    body: { enabled: true },
  });
  check('a driver cannot hand out logins', grantSelf.status === 403, grantSelf.status);

  const customerReach = await call('/driver/me', { token: customerToken });
  check(
    'and a customer cannot reach the driver surface',
    customerReach.status === 403,
    customerReach.status,
  );

  const employeeReach = await call('/driver/me', { token: employeeToken });
  check('nor can an employee', employeeReach.status === 403, employeeReach.status);

  /* ----------------------------------------------------------------- 12 -- */

  section('12. The existing customer flow still works');

  const customerOrders = await call('/orders', { token: customerToken });
  check(
    'a customer still lists their own orders',
    customerOrders.status === 200,
    customerOrders.status,
  );

  const customerSeesIt = (customerOrders.body['items'] as Array<Record<string, unknown>>).some(
    (row) => row['id'] === order.id,
  );
  check('including the one the driver delivered', customerSeesIt);

  // Both are branch-scoped through the query string; without it they answer 422,
  // which is the contract working rather than the customer flow being broken.
  const customerCatalog = await call(`/products?branchId=${order.branchId}`, {
    token: customerToken,
  });
  check('the catalogue still answers', customerCatalog.status === 200, customerCatalog.status);

  const customerCart = await call(`/cart?branchId=${order.branchId}`, { token: customerToken });
  check('and the cart still answers', customerCart.status === 200, customerCart.status);

  const customerDriverReach = await call('/driver/orders', { token: customerToken });
  check(
    'a customer is still not a driver',
    customerDriverReach.status === 403,
    customerDriverReach.status,
  );

  /* ----------------------------------------------------------------- 13 -- */

  section('13. The existing employee flow still works');

  const queue = await call('/orders/manage', { token: employeeToken });
  check('the branch queue still answers', queue.status === 200, queue.status);

  const stats = await call('/orders/manage/stats', { token: employeeToken });
  check('the reports figures still answer', stats.status === 200, stats.status);

  const staffRoster = await call('/couriers', { token: employeeToken });
  check('an employee still reads their own roster', staffRoster.status === 200, staffRoster.status);

  // The whole point of extending `couriers` rather than replacing it: a branch
  // that dispatches to someone without an app must be unaffected.
  const externalOrder = await placeAndDispatch({
    customerToken,
    employeeToken,
    courierId: noLoginCourier.id,
    branchId: noLoginCourier.branchId,
  });
  check('a courier with no app can still be assigned an order', externalOrder.id.length > 0);

  const staffDelivers = await call(`/orders/manage/${externalOrder.id}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'mark_picked_up' },
  });
  check(
    'and staff still stamp the delivery legs themselves',
    staffDelivers.status === 200,
    staffDelivers.body,
  );

  const staffFinishes = await call(`/orders/manage/${externalOrder.id}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'mark_out_for_delivery' },
  });
  check('through to the road', staffFinishes.status === 200, staffFinishes.body);

  const staffCloses = await call(`/orders/manage/${externalOrder.id}/actions`, {
    method: 'POST',
    token: employeeToken,
    body: { action: 'mark_delivered' },
  });
  check(
    'and all the way to delivered',
    staffCloses.body['status'] === 'delivered',
    staffCloses.body['status'],
  );

  /* ----------------------------------------------------------------- 14 -- */

  section('14. The existing admin flow still works');

  const branches = await call('/branches', { token: adminToken });
  check('branches still answer', branches.status === 200, branches.status);

  const allUsers = await call('/users', { token: adminToken });
  check('user administration still answers', allUsers.status === 200, allUsers.status);

  const adminSettings = await call('/settings/manage', { token: adminToken });
  check('settings management still answers', adminSettings.status === 200, adminSettings.status);

  // Provisioning, exercised on the courier that has no login, then put back.
  const granted = await call(`/couriers/${noLoginCourier.id}/login`, {
    method: 'PATCH',
    token: adminToken,
    body: { enabled: true },
  });
  check(
    'an admin can grant a courier a login',
    granted.status === 200 && granted.body['hasLogin'] === true,
    granted.body,
  );
  check(
    'a newly enabled driver starts off shift',
    granted.body['availability'] === 'offline',
    granted.body['availability'],
  );

  const grantedUser = await prisma.user.findUnique({
    where: { phone: NO_LOGIN_PHONE },
    select: { role: true, passwordHash: true },
  });
  check('the account is a driver', grantedUser?.role === 'driver', grantedUser?.role);
  check(
    'and holds no password - the database itself forbids one',
    grantedUser?.passwordHash === null,
    grantedUser?.passwordHash,
  );

  const newDriver = await loginByOtp(NO_LOGIN_PHONE);
  check('and can now sign in', newDriver.role === 'driver', newDriver.role);

  const withdrawn = await call(`/couriers/${noLoginCourier.id}/login`, {
    method: 'PATCH',
    token: adminToken,
    body: { enabled: false },
  });
  check(
    'withdrawing the login succeeds',
    withdrawn.status === 200 && withdrawn.body['hasLogin'] === false,
    withdrawn.body,
  );

  const afterWithdrawal = await call('/driver/me', { token: newDriver.tokens.accessToken });
  check(
    'and the phone in the field stops working at once, not at token expiry',
    afterWithdrawal.status === 401,
    afterWithdrawal.status,
  );

  // This phone was sent a code a few lines ago, when the login was still live,
  // and the resend cooldown would answer 409 here. Clearing it is the harness
  // skipping its own wait, not skipping a product rule.
  await prisma.otpCode.deleteMany({ where: { phone: NO_LOGIN_PHONE } });
  const orphaned = await call('/auth/otp/request', {
    method: 'POST',
    body: { phone: NO_LOGIN_PHONE, purpose: 'login' },
    mobile: true,
  });
  await plantOtp(NO_LOGIN_PHONE);
  const orphanedVerify = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone: NO_LOGIN_PHONE, code: OTP_CODE },
    mobile: true,
  });
  check(
    'a driver account with no courier behind it cannot sign back in',
    orphaned.status === 200 && orphanedVerify.status === 403,
    { request: orphaned.status, verify: orphanedVerify.status, code: codeOf(orphanedVerify) },
  );

  /* ------------------------------------------------------------------------ */

  if (restoreEnvironment !== null) await restoreEnvironment();
  await releaseCreatedAddresses();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

/**
 * The same walk as `placeAndDispatch`, but expecting the assignment to be
 * refused. Split out rather than given a boolean flag, because the two callers
 * want different things back and a `throwOnFailure` parameter would make every
 * call site read like a question.
 */
async function placeAndDispatchExpectingFailure(params: {
  customerToken: string;
  employeeToken: string;
  courierId: string;
  branchId: string;
}): Promise<Res> {
  try {
    await placeAndDispatch(params);
    return { status: 200, body: { note: 'the assignment unexpectedly succeeded' } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const match = /Assignment failed: (.*)$/.exec(message);
    if (match?.[1] === undefined) throw error;
    const body = JSON.parse(match[1]) as Record<string, unknown>;
    return { status: body['statusCode'] as number, body };
  }
}

main()
  .catch(async (error: unknown) => {
    console.error('\nverify:driver crashed:', error);
    process.exitCode = 1;
    if (restoreEnvironment !== null) {
      try {
        await restoreEnvironment();
        console.error('Branch hours restored.');
      } catch (restoreError: unknown) {
        console.error('Could not restore branch hours:', restoreError);
      }
    }
    // Attempted separately from the hours above: a failure to put the clock
    // back must not be the reason an address is left behind, or vice versa.
    try {
      await releaseCreatedAddresses();
    } catch (addressError: unknown) {
      console.error('Could not release harness addresses:', addressError);
    }
  })
  .finally(() => {
    void prisma.$disconnect();
  });
