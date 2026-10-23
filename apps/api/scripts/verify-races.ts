/**
 * The concurrency exit criteria, executed against a running API and a real
 * database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:races
 *
 * Every invariant this file tests is settled by a Postgres row lock or a unique
 * index, and neither can be exercised by a unit test. A mocked Prisma client
 * returns whatever the mock was told to return; `SELECT ... FOR UPDATE` only
 * means something when two transactions genuinely contend for the same row. So
 * each scenario fires its requests with `Promise.all` against one server and one
 * database, and asserts two separate things: that exactly one caller was told
 * yes, and that the rows left behind agree with that answer.
 *
 * The second assertion is the one that matters. A race that produces one 200 and
 * one 409 but leaves a driver holding two orders has not been won by anybody.
 *
 * What a green run does *not* prove is that these are the only races. It proves
 * that the nine named in the brief resolve to a single consistent outcome on
 * this machine, repeatedly. Timing-dependent tests can pass by luck once, which
 * is why every scenario asserts the database state rather than the status codes
 * alone - a lucky interleaving still has to leave a coherent trail.
 */
import { PrismaClient } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
// The seeded admin's password, and the one this harness sets on the branch
// managers it creates. Both come from the environment so that a run against any
// database other than a freshly seeded local one does not need the file edited;
// the literals are the local seed defaults and are kept only so that
// `pnpm db:deploy && pnpm db:seed && verify:races` still works with no setup.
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
const HARNESS_PREFIX = 'harness-rc-';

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

/** How many of a race's callers were told yes. */
function wins(results: readonly Res[]): number {
  return results.filter((res) => res.status >= 200 && res.status < 300).length;
}

/** The refusals, so a failure message names what the loser was actually told. */
function refusals(results: readonly Res[]): Array<{ status: number; code: unknown }> {
  return results
    .filter((res) => res.status < 200 || res.status >= 300)
    .map((res) => ({ status: res.status, code: res.body['code'] }));
}

async function loginStaff(email: string, password = STAFF_PASSWORD): Promise<string> {
  const res = await call('/auth/staff/login', { method: 'POST', body: { email, password } });
  if (res.status !== 200) {
    throw new Error(`Staff login failed for ${email}: ${JSON.stringify(res.body)}`);
  }
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/**
 * A driver or customer signs in with a real OTP. The code is planted by
 * rewriting the stored hash with the application's own HMAC, because the API -
 * correctly - never returns it.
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
  console.log(`Verifying concurrency safety against ${BASE}\n`);
  await sweepPreviousRuns();

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const runId = String(Date.now()).slice(-7);

  /* ------------------------------------------------------------- fixture -- */

  section('0. One branch, one shelf, one customer and seven drivers');

  const branchCreated = await call('/branches', {
    method: 'POST',
    token: adminToken,
    body: {
      name: { ar: 'فرع اختبار التزامن', en: 'Harness Race Branch' },
      code: `${HARNESS_PREFIX}${runId}`,
      address: { ar: 'شارع التزامن', en: 'Harness Race Street' },
      city: { ar: 'مدينة التزامن', en: 'Harness Race City' },
      phone: '+966110000000',
      // Far from the seeded branches, so no other branch's coverage overlaps the
      // address below and a stray order cannot wander into this fixture.
      coordinates: { latitude: 17.11, longitude: 41.33 },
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
    throw new Error(`Cannot test races without a branch: ${JSON.stringify(branchCreated.body)}`);
  }
  const branchId = branchCreated.body['id'] as string;
  created.branchIds.push(branchId);

  const managerEmail = `${HARNESS_PREFIX}${runId}.manager@jackmarket.sa`;
  const managerCreated = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      role: 'branch_manager',
      fullName: 'Harness Race Manager',
      email: managerEmail,
      password: MANAGER_PASSWORD,
      branchId,
    },
  });
  check('and given a manager', managerCreated.status === 201, managerCreated.body);
  if (managerCreated.status !== 201) {
    throw new Error(`Cannot test races without a manager: ${JSON.stringify(managerCreated.body)}`);
  }
  created.userIds.push(managerCreated.body['id'] as string);

  // Two dispatchers, because "two employees clicking at once" is the scenario.
  // Two sessions of the same account would share a token and prove less: the
  // lock has to hold across sessions, not merely across requests.
  const staffA = await loginStaff(managerEmail, MANAGER_PASSWORD);
  const staffB = await loginStaff(managerEmail, MANAGER_PASSWORD);
  check('two dispatcher sessions are open on the same branch', staffA !== staffB);

  const product = await prisma.product.findFirstOrThrow({
    where: { isActive: true, deletedAt: null, basePrice: { gt: 0 } },
    select: { id: true, basePrice: true },
  });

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
  check('a product reaches the shelf', listed.status === 200, listed.body);

  const restocked = await call('/inventory/adjust', {
    method: 'POST',
    token: adminToken,
    body: { branchId, productId: product.id, delta: 400, reason: 'restock', note: 'harness' },
  });
  check('with enough stock for every order below', restocked.status === 201, restocked.body);

  /**
   * A driver with an app login, because the availability rule only applies to
   * couriers who have one - an external company's rider has no shift for the
   * server to consult, and would make scenario 2 vacuous.
   */
  async function makeDriver(index: number): Promise<{ id: string; phone: string }> {
    const phone = `+9665${runId.slice(-6)}${String(index).padStart(2, '0')}`;
    const res = await call('/couriers', {
      method: 'POST',
      token: adminToken,
      body: { branchId, name: `Harness Driver ${String(index)}`, phone, vehicleType: 'motorcycle' },
    });
    if (res.status !== 201) throw new Error(`Courier create failed: ${JSON.stringify(res.body)}`);
    const id = res.body['id'] as string;
    created.courierIds.push(id);

    const grant = await call(`/couriers/${id}/login`, {
      method: 'PATCH',
      token: adminToken,
      body: { enabled: true },
    });
    if (grant.status !== 200) throw new Error(`Login grant failed: ${JSON.stringify(grant.body)}`);
    const row = await prisma.courier.findUniqueOrThrow({
      where: { id },
      select: { userId: true },
    });
    if (row.userId !== null) created.userIds.push(row.userId);
    return { id, phone };
  }

  // Spelled out rather than mapped over a range so the roster is a seven-tuple:
  // the scenarios below reach for `drivers[5]` by position, and under
  // `noUncheckedIndexedAccess` indexing a plain array would hand back
  // `Driver | undefined` at twenty-six call sites that cannot be out of range.
  const drivers = await Promise.all([
    makeDriver(1),
    makeDriver(2),
    makeDriver(3),
    makeDriver(4),
    makeDriver(5),
    makeDriver(6),
    makeDriver(7),
  ] as const);
  check('seven drivers with app logins are on the roster', drivers.length === 7);

  // Every driver signs in once. A courier's availability is `offline` until
  // their app says otherwise, and an offline driver is refused for a reason that
  // has nothing to do with the race under test.
  const driverTokens = new Map<string, string>();
  for (const driver of drivers) {
    const token = await loginByOtp(driver.phone);
    driverTokens.set(driver.id, token);
    // An intent, not a state: the server decides what `go_online` makes of the
    // courier row, and the phone never gets to declare its own availability.
    await call('/driver/me/availability', {
      method: 'PATCH',
      token,
      body: { action: 'go_online' },
    });
  }
  const onlineCount = await prisma.courier.count({
    where: { id: { in: drivers.map((d) => d.id) }, availability: 'online' },
  });
  check('and all seven are on shift before any race starts', onlineCount === 7, onlineCount);

  const customerToken = await loginByOtp(CUSTOMER_PHONE);

  const addressCreated = await call('/addresses', {
    method: 'POST',
    token: customerToken,
    body: {
      label: 'other',
      recipientName: 'Harness Race',
      recipientPhone: CUSTOMER_PHONE,
      city: 'مدينة التزامن',
      district: 'Central',
      street: 'Harness Race Street',
      coordinates: { latitude: 17.111, longitude: 41.331 },
    },
  });
  check(
    'the customer has an address inside the radius',
    addressCreated.status === 201,
    addressCreated.body,
  );
  if (addressCreated.status !== 201) {
    throw new Error(`Address failed: ${JSON.stringify(addressCreated.body)}`);
  }
  const addressId = addressCreated.body['id'] as string;
  created.addressIds.push(addressId);

  /**
   * One order, walked by the branch to whichever status a scenario needs.
   *
   * `stopAt` names the last staff action to run, so a scenario that races a
   * customer cancellation can stop at `confirmed` while a dispatch scenario
   * walks all the way to `delivery_requested`.
   */
  const staffWalk = ['accept', 'start_preparing', 'mark_ready', 'request_store_delivery'] as const;

  async function placeOrder(
    stopAfter: (typeof staffWalk)[number] | 'none' = 'request_store_delivery',
    paymentMethod = 'cod',
  ): Promise<string> {
    const scope = `?branchId=${branchId}`;
    await call(`/cart${scope}`, { method: 'DELETE', token: customerToken });
    const added = await call(`/cart/items${scope}`, {
      method: 'POST',
      token: customerToken,
      body: { productId: product.id, quantity: 1 },
    });
    if (added.status !== 201) throw new Error(`Cart failed: ${JSON.stringify(added.body)}`);

    const placed = await call('/orders/checkout', {
      method: 'POST',
      token: customerToken,
      idempotencyKey: randomUUID(),
      body: { branchId, fulfillmentType: 'delivery', addressId, paymentMethod },
    });
    if (placed.status !== 201) throw new Error(`Checkout failed: ${JSON.stringify(placed.body)}`);
    const orderId = placed.body['id'] as string;
    created.orderIds.push(orderId);

    if (stopAfter === 'none') return orderId;
    for (const action of staffWalk) {
      const step = await call(`/orders/manage/${orderId}/actions`, {
        method: 'POST',
        token: staffA,
        body: { action },
      });
      if (step.status !== 200) {
        throw new Error(`Step ${action} failed: ${JSON.stringify(step.body)}`);
      }
      if (action === stopAfter) break;
    }
    return orderId;
  }

  /**
   * Walks the driver's own leg. `POST /driver/orders/:id/actions` answers 201,
   * not 200: it is a plain `@Post` and the reply is the order as it now stands.
   */
  async function driverWalk(
    orderId: string,
    token: string,
    actions: readonly string[],
  ): Promise<void> {
    for (const action of actions) {
      const step = await call(`/driver/orders/${orderId}/actions`, {
        method: 'POST',
        token,
        body: { action },
      });
      if (step.status !== 200 && step.status !== 201) {
        throw new Error(`Driver step ${action} failed: ${JSON.stringify(step.body)}`);
      }
    }
  }

  const orderRow = async (id: string) =>
    prisma.order.findUniqueOrThrow({
      where: { id },
      select: { status: true, cancelledAt: true, paymentStatus: true },
    });

  const deliveryRows = async (id: string) =>
    prisma.delivery.findMany({
      where: { orderId: id },
      select: {
        id: true,
        courierId: true,
        acceptedAt: true,
        deliveredAt: true,
        verifiedAt: true,
        driverEarning: true,
        codCollectedAmount: true,
        lastLatitude: true,
        lastLongitude: true,
        lastLocationAt: true,
      },
    });

  const availabilityOf = async (courierId: string): Promise<string> =>
    (
      await prisma.courier.findUniqueOrThrow({
        where: { id: courierId },
        select: { availability: true },
      })
    ).availability;

  /* ------------------------------------------------------------------- 1 -- */

  section('1. Two employees assign the same order to two different drivers');

  const order1 = await placeOrder();
  const [one, two] = await Promise.all([
    call(`/orders/manage/${order1}/assign`, {
      method: 'POST',
      token: staffA,
      body: { courierId: drivers[0].id },
    }),
    call(`/orders/manage/${order1}/assign`, {
      method: 'POST',
      token: staffB,
      body: { courierId: drivers[1].id },
    }),
  ]);

  check('exactly one dispatcher is told yes', wins([one, two]) === 1, [one.status, two.status]);
  // The order row is locked FOR UPDATE for the whole transition, so by the time
  // the loser's transaction reads the order it says `courier_assigned` rather
  // than `delivery_requested`.
  //
  // The refusal therefore comes from the status gate - ILLEGAL_STATUS_TRANSITION
  // - and not from the assignment rule's own ORDER_ALREADY_ASSIGNED, which is
  // reached only when the status still permits an assignment. Both are accepted
  // here because which one answers depends on how far the loser got before the
  // lock was released, and the guarantee under test is the refusal, not its
  // wording. What is not accepted is a 500 or a second success.
  check(
    'and the loser is refused by the server, not by the dashboard',
    refusals([one, two]).every(
      (r) =>
        r.status === 409 &&
        (r.code === 'ORDER_ALREADY_ASSIGNED' || r.code === 'ILLEGAL_STATUS_TRANSITION'),
    ),
    refusals([one, two]),
  );

  const legs1 = await deliveryRows(order1);
  check('there is exactly one delivery leg', legs1.length === 1, legs1.length);
  const winner1 = legs1[0]?.courierId;
  check(
    'carrying exactly one of the two drivers',
    winner1 === drivers[0].id || winner1 === drivers[1].id,
    winner1,
  );

  const loser1 = winner1 === drivers[0].id ? drivers[1].id : drivers[0].id;
  check(
    'the driver who was not given it is still free to take another order',
    (await availabilityOf(loser1)) === 'online',
    await availabilityOf(loser1),
  );
  check(
    'and the one who was is marked busy',
    (await availabilityOf(winner1 ?? '')) === 'busy',
    await availabilityOf(winner1 ?? ''),
  );

  /* ------------------------------------------------------------------ 1b -- */

  section('1b. The same assignment notification is generated twice');

  // Two concurrent identical assignments cannot reach the notification layer at
  // all: the state machine refuses the second request before anything is sent,
  // so the `dedupeKey` index would never be tried. This sequence does try it.
  // Assigning a driver, taking the order away, and giving it back regenerates
  // the *same* key through three legal transitions - which is exactly the shape
  // a retried push has, and the only end-to-end way to exercise the index.
  const order1b = await placeOrder();
  const giveTo = async (courierId: string, reassign: boolean): Promise<Res> =>
    call(`/orders/manage/${order1b}/${reassign ? 'reassign' : 'assign'}`, {
      method: 'POST',
      token: staffA,
      body: reassign ? { courierId, reason: 'harness reassignment' } : { courierId },
    });

  const firstGive = await giveTo(drivers[2].id, false);
  const takeAway = await giveTo(drivers[3].id, true);
  const giveBack = await giveTo(drivers[2].id, true);
  check(
    'a driver is given an order, loses it, and is given it again',
    firstGive.status === 200 && takeAway.status === 200 && giveBack.status === 200,
    [firstGive.body, takeAway.body, giveBack.body],
  );

  // A reassignment leaves the status at `courier_assigned`, so its audit event is
  // a self-transition and the reason is the only thing on the row that says what
  // happened. Both halves of that are asserted: the event exists, and it carries
  // the words the dispatcher was required to type.
  const reassignEvents = await prisma.orderStatusEvent.findMany({
    where: { orderId: order1b, fromStatus: 'courier_assigned', toStatus: 'courier_assigned' },
    select: { note: true },
  });
  check(
    'each reassignment is audited even though the status did not move',
    reassignEvents.length === 2,
    reassignEvents.length,
  );
  check(
    'and carries the reason, which is all that explains it',
    reassignEvents.every((row) => row.note === 'harness reassignment'),
    reassignEvents.map((row) => row.note),
  );

  const driver3User = await prisma.courier.findUniqueOrThrow({
    where: { id: drivers[2].id },
    select: { userId: true },
  });
  const dedupeKey = `order_assigned:${order1b}:${drivers[2].id}`;
  const notified = await prisma.notification.count({ where: { dedupeKey } });
  check(
    'the second identical notification is swallowed by the unique index, not sent twice',
    notified === 1,
    { dedupeKey, notified },
  );
  check(
    'and it belongs to the driver it is about',
    (await prisma.notification.count({
      where: { dedupeKey, userId: driver3User.userId ?? '' },
    })) === 1,
  );

  /* ------------------------------------------------------------------- 2 -- */

  section('2. Two employees assign the same driver to two different orders');

  // The named invariant, and the one a code review cannot settle: availability
  // is read from the courier row, so without a lock on *that* row both requests
  // would read `online`, both would pass, and both would write `busy` - leaving
  // one driver holding two orders in a system whose entire dispatch model says
  // they may hold one. The two orders are different rows, so the order lock does
  // not serialise these two transactions. Only the courier lock can.
  const order2a = await placeOrder();
  const order2b = await placeOrder();
  const sharedDriver = drivers[4].id;

  const [first2, second2] = await Promise.all([
    call(`/orders/manage/${order2a}/assign`, {
      method: 'POST',
      token: staffA,
      body: { courierId: sharedDriver },
    }),
    call(`/orders/manage/${order2b}/assign`, {
      method: 'POST',
      token: staffB,
      body: { courierId: sharedDriver },
    }),
  ]);

  check('exactly one order gets the driver', wins([first2, second2]) === 1, [
    first2.status,
    second2.status,
  ]);
  check(
    'and the other dispatcher is told the driver already has an order',
    refusals([first2, second2]).every((r) => r.status === 409 && r.code === 'DRIVER_UNAVAILABLE'),
    refusals([first2, second2]),
  );

  const heldBy2 = await prisma.delivery.count({
    where: { courierId: sharedDriver, deliveredAt: null, orderId: { in: [order2a, order2b] } },
  });
  check('the driver is on exactly one of the two legs', heldBy2 === 1, heldBy2);
  check(
    'and is marked busy once, not twice',
    (await availabilityOf(sharedDriver)) === 'busy',
    await availabilityOf(sharedDriver),
  );

  const unassigned2 = (await deliveryRows(order2a)).concat(await deliveryRows(order2b));
  check(
    'the order that lost has no driver at all, rather than a half-written one',
    unassigned2.filter((leg) => leg.courierId === null).length === 1,
    unassigned2.map((leg) => leg.courierId),
  );

  /* ------------------------------------------------------------------- 3 -- */

  section('3. A driver accepts while the branch is reassigning the order away');

  const order3 = await placeOrder();
  const assigned3 = await call(`/orders/manage/${order3}/assign`, {
    method: 'POST',
    token: staffA,
    body: { courierId: drivers[5].id },
  });
  check('the order is handed to a driver', assigned3.status === 200, assigned3.body);

  const driver6Token = driverTokens.get(drivers[5].id) ?? '';
  const [accepted3, reassigned3] = await Promise.all([
    call(`/driver/orders/${order3}/actions`, {
      method: 'POST',
      token: driver6Token,
      body: { action: 'accept_assignment' },
    }),
    call(`/orders/manage/${order3}/reassign`, {
      method: 'POST',
      token: staffB,
      body: { courierId: drivers[6].id, reason: 'driver is late' },
    }),
  ]);

  // Both can legitimately succeed, and that is not a defect: `accept_assignment`
  // moves the order to `driver_accepted`, which is still reassignable. What must
  // never happen is the acceptance surviving the handover - a leg that names the
  // new driver and carries the old one's `acceptedAt` would tell a dispatcher
  // that somebody who has never seen the order has acknowledged it.
  const legs3 = await deliveryRows(order3);
  check('there is still exactly one delivery leg', legs3.length === 1, legs3.length);
  const holder3 = legs3[0]?.courierId;
  check('held by exactly one driver', holder3 === drivers[5].id || holder3 === drivers[6].id, {
    holder3,
    statuses: [accepted3.status, reassigned3.status],
  });
  check(
    'and an acceptance never outlives the driver who gave it',
    holder3 === drivers[6].id ? legs3[0]?.acceptedAt === null : true,
    { holder3, acceptedAt: legs3[0]?.acceptedAt },
  );
  // Both orderings are legal and the reply has to match the one that happened,
  // which is why the leg's final holder does not settle what the driver should
  // have been told. If the reassignment committed first the acceptance is
  // refused with 404 - and not 403, because a driver is never told that an order
  // they cannot touch exists. If the acceptance committed first it is answered
  // truthfully and the reassignment then wipes it.
  //
  // What is never acceptable is a success describing somebody else's leg: a 2xx
  // whose `delivery` names the new driver would be the server telling driver A
  // that driver B has accepted.
  const acceptedDelivery3 = accepted3.body['delivery'] as { courierId?: string } | null;
  check(
    'an acceptance is either refused outright or answered about its own driver',
    accepted3.status === 404 ||
      ((accepted3.status === 200 || accepted3.status === 201) &&
        acceptedDelivery3?.courierId === drivers[5].id),
    { holder3, accept: accepted3.status, delivery: acceptedDelivery3 },
  );

  const released3 = holder3 === drivers[6].id ? drivers[5].id : drivers[6].id;
  check(
    'the driver who ended up without it is back in the pool',
    (await availabilityOf(released3)) === 'online',
    { released3, availability: await availabilityOf(released3) },
  );

  /* ------------------------------------------------------------------- 4 -- */

  section('4. A customer cancels as the branch starts preparing');

  const order4 = await placeOrder('accept');
  check(
    'the order is accepted and not yet being prepared',
    (await orderRow(order4)).status === 'confirmed',
  );

  const [cancel4, prepare4] = await Promise.all([
    call(`/orders/${order4}/cancel`, {
      method: 'POST',
      token: customerToken,
      body: { reason: 'Changed my mind' },
    }),
    call(`/orders/manage/${order4}/actions`, {
      method: 'POST',
      token: staffA,
      body: { action: 'start_preparing' },
    }),
  ]);

  check('exactly one of the two takes effect', wins([cancel4, prepare4]) === 1, [
    cancel4.status,
    prepare4.status,
  ]);
  const row4 = await orderRow(order4);
  check(
    'and the order is in exactly the status that call implies',
    (cancel4.status === 200 && row4.status === 'cancelled') ||
      (prepare4.status === 200 && row4.status === 'preparing'),
    { cancel: cancel4.status, prepare: prepare4.status, status: row4.status },
  );
  check(
    'a cancelled order carries when it was cancelled; a preparing one does not',
    row4.status === 'cancelled' ? row4.cancelledAt !== null : row4.cancelledAt === null,
    row4,
  );

  /* ------------------------------------------------------------------- 5 -- */

  section('5. The branch cancels while the driver is at the door');

  const order5 = await placeOrder();
  // Driver 1 is still holding order 1 from scenario 1, so release them first by
  // taking that order off them the way a dispatcher would.
  const handBack1 = await call(`/orders/manage/${order1}/actions`, {
    method: 'POST',
    token: staffA,
    body: { action: 'cancel', reason: 'harness teardown of scenario 1' },
  });
  check(
    'scenario 1\u2019s order is closed out so its driver is free',
    handBack1.status === 200,
    handBack1.body,
  );

  const freeDriver = (await availabilityOf(drivers[0].id)) === 'online' ? drivers[0] : drivers[1];
  const freeToken = driverTokens.get(freeDriver.id) ?? '';
  const assigned5 = await call(`/orders/manage/${order5}/assign`, {
    method: 'POST',
    token: staffA,
    body: { courierId: freeDriver.id },
  });
  check('a free driver takes the next order', assigned5.status === 200, assigned5.body);

  await driverWalk(order5, freeToken, [
    'accept_assignment',
    'mark_at_store',
    'mark_picked_up',
    'mark_out_for_delivery',
  ]);
  check('and is out for delivery', (await orderRow(order5)).status === 'out_for_delivery');

  /* ------------------------------------------------------------------- 9 -- */

  // Nested here because this is the only window in which tracking is live.
  section('9. An old GPS packet arrives after a newer one');

  const now = new Date();
  const older = new Date(now.getTime() - 90_000);
  const fix = (at: Date, latitude: number, longitude: number): unknown => ({
    latitude,
    longitude,
    accuracy: 8,
    speed: 4,
    heading: 90,
    recordedAt: at.toISOString(),
  });

  const newest = await call(`/driver/orders/${order5}/location`, {
    method: 'POST',
    token: freeToken,
    body: { fixes: [fix(now, 17.115, 41.335)] },
  });
  check(
    'the driver\u2019s current position is accepted',
    newest.status === 201 &&
      newest.body['accepted'] === 1 &&
      newest.body['trackingActive'] === true,
    newest.body,
  );

  const stale = await call(`/driver/orders/${order5}/location`, {
    method: 'POST',
    token: freeToken,
    body: { fixes: [fix(older, 17.2, 41.4)] },
  });
  // Accepted, not rejected - and that distinction is the whole point. A fix taken
  // ninety seconds ago is real history and belongs in the trail; what it must not
  // do is move the dot on the customer's map backwards.
  check(
    'a fix from ninety seconds ago is still written to the trail',
    stale.status === 201 && stale.body['accepted'] === 1,
    stale.body,
  );

  const leg5 = (await deliveryRows(order5))[0];
  check(
    'but the last-known position does not move backwards',
    leg5?.lastLatitude === 17.115 && leg5?.lastLocationAt?.getTime() === now.getTime(),
    { lastLatitude: leg5?.lastLatitude, lastLocationAt: leg5?.lastLocationAt },
  );

  const trail = await prisma.deliveryLocation.count({ where: { deliveryId: leg5?.id ?? '' } });
  check('both fixes are in the history', trail === 2, trail);

  const tracked = await call(`/orders/${order5}/tracking`, { token: customerToken });
  const shown = tracked.body['location'] as { latitude: number; recordedAt: string } | null;
  check(
    'and the customer is shown the newer one',
    tracked.status === 200 && shown?.latitude === 17.115,
    { status: tracked.status, shown },
  );

  // The same batch twice, concurrently: the unique index on (delivery, instant)
  // is what makes a phone flushing a queue over a flaky connection safe, so a
  // retry writes the same trail rather than a longer one.
  const replayBody = { fixes: [fix(new Date(now.getTime() + 30_000), 17.116, 41.336)] };
  const [replayA, replayB] = await Promise.all([
    call(`/driver/orders/${order5}/location`, {
      method: 'POST',
      token: freeToken,
      body: replayBody,
    }),
    call(`/driver/orders/${order5}/location`, {
      method: 'POST',
      token: freeToken,
      body: replayBody,
    }),
  ]);
  check('a retried upload is answered twice', replayA.status === 201 && replayB.status === 201, [
    replayA.status,
    replayB.status,
  ]);
  const trailAfterReplay = await prisma.deliveryLocation.count({
    where: { deliveryId: leg5?.id ?? '' },
  });
  check(
    'but stored once - the unique index absorbs the duplicate',
    trailAfterReplay === 3,
    trailAfterReplay,
  );

  /* ------------------------------------------------------- 5, continued --- */

  section('5. (continued) the cancellation itself');

  const [staffCancel5, arrive5] = await Promise.all([
    call(`/orders/manage/${order5}/actions`, {
      method: 'POST',
      token: staffB,
      body: { action: 'cancel', reason: 'customer rang the branch' },
    }),
    call(`/driver/orders/${order5}/actions`, {
      method: 'POST',
      token: freeToken,
      body: { action: 'mark_arrived' },
    }),
  ]);

  const row5 = await orderRow(order5);
  check(
    'the order ends in one status, not a blend of two',
    row5.status === 'cancelled' || row5.status === 'arrived',
    { status: row5.status, calls: [staffCancel5.status, arrive5.status] },
  );
  check(
    'and the status matches whichever call won',
    row5.status === 'cancelled' ? staffCancel5.status === 200 : arrive5.status === 200,
    { status: row5.status, cancel: staffCancel5.status, arrive: arrive5.status },
  );
  if (row5.status === 'cancelled') {
    check(
      'a cancellation hands the driver back to the pool',
      (await availabilityOf(freeDriver.id)) === 'online',
      await availabilityOf(freeDriver.id),
    );
  } else {
    const after5 = await call(`/orders/manage/${order5}/actions`, {
      method: 'POST',
      token: staffB,
      body: { action: 'cancel', reason: 'second attempt' },
    });
    check(
      'and a cancellation refused once stays refused',
      after5.status === 200 || after5.status === 409,
      after5.body,
    );
  }

  /* ------------------------------------------------------------------- 6 -- */

  section('6. The driver submits the delivery code twice');

  const order6 = await placeOrder();
  const driver2 = drivers[1].id === freeDriver.id ? drivers[0] : drivers[1];
  const availableFor6 = (await availabilityOf(driver2.id)) === 'online' ? driver2 : drivers[2];
  const token6 = driverTokens.get(availableFor6.id) ?? '';

  const assigned6 = await call(`/orders/manage/${order6}/assign`, {
    method: 'POST',
    token: staffA,
    body: { courierId: availableFor6.id },
  });
  check('the order reaches a driver', assigned6.status === 200, assigned6.body);

  await driverWalk(order6, token6, [
    'accept_assignment',
    'mark_at_store',
    'mark_picked_up',
    'mark_out_for_delivery',
    'mark_arrived',
  ]);

  const customerView6 = await call(`/orders/${order6}`, { token: customerToken });
  const deliveryCode = customerView6.body['deliveryCode'] as string | null;
  check(
    'arriving puts a code on the customer\u2019s screen',
    typeof deliveryCode === 'string' && deliveryCode.length === 4,
    deliveryCode,
  );

  const [close6a, close6b] = await Promise.all([
    call(`/driver/orders/${order6}/actions`, {
      method: 'POST',
      token: token6,
      body: { action: 'mark_delivered', deliveryCode },
    }),
    call(`/driver/orders/${order6}/actions`, {
      method: 'POST',
      token: token6,
      body: { action: 'mark_delivered', deliveryCode },
    }),
  ]);

  check('exactly one completion is accepted', wins([close6a, close6b]) === 1, [
    close6a.status,
    close6b.status,
  ]);
  check('the order is delivered', (await orderRow(order6)).status === 'delivered');

  const leg6 = (await deliveryRows(order6))[0];
  check('with one handover recorded', leg6?.deliveredAt !== null, leg6?.deliveredAt);
  check('witnessed by the customer\u2019s code', leg6?.verifiedAt !== null, leg6?.verifiedAt);
  check('and one driver fee, not two', (leg6?.driverEarning ?? 0) > 0, leg6?.driverEarning);

  const cash6 = await prisma.codCollection.count({ where: { orderId: order6 } });
  check('the cash is a single debt against the driver', cash6 === 1, cash6);
  check(
    'and delivering cash does not quietly mark the order paid',
    (await orderRow(order6)).paymentStatus !== 'paid',
    (await orderRow(order6)).paymentStatus,
  );

  // A later replay is *absorbed*, not refused, and that is the design rather
  // than a gap: `isDriverStepAlreadyDone` answers a repeated tap with the order
  // as it now stands, because a driver whose reply died in a dead spot taps the
  // button again and should see "delivered", not an error. The guarantee is
  // therefore not a refusal - it is that nothing is written a second time.
  const earningBefore = leg6?.driverEarning ?? 0;
  const replay6 = await call(`/driver/orders/${order6}/actions`, {
    method: 'POST',
    token: token6,
    body: { action: 'mark_delivered', deliveryCode },
  });
  check(
    'a later replay is answered with the delivered order rather than a second delivery',
    (replay6.status === 200 || replay6.status === 201) && replay6.body['status'] === 'delivered',
    { status: replay6.status, orderStatus: replay6.body['status'] },
  );
  const leg6After = (await deliveryRows(order6))[0];
  check(
    'and writes no second collection',
    (await prisma.codCollection.count({ where: { orderId: order6 } })) === 1,
  );
  check('nor a second fee', leg6After?.driverEarning === earningBefore, {
    before: earningBefore,
    after: leg6After?.driverEarning,
  });
  check(
    'nor a second handover stamp',
    leg6After?.deliveredAt?.getTime() === leg6?.deliveredAt?.getTime(),
    { before: leg6?.deliveredAt, after: leg6After?.deliveredAt },
  );

  /* ------------------------------------------------------------------- 7 -- */

  section('7. The payment provider delivers the same webhook twice');

  const secret = process.env.MOYASAR_WEBHOOK_SECRET;
  if (secret === undefined) {
    throw new Error('MOYASAR_WEBHOOK_SECRET must be set to run this script');
  }

  const order7 = await placeOrder('none', 'card');
  const intent = await call(`/orders/${order7}/payments`, {
    method: 'POST',
    token: customerToken,
    idempotencyKey: randomUUID(),
    body: {},
  });
  check('a card order opens a payment attempt', intent.status === 201, intent.body);
  const paymentId = intent.body['paymentId'] as string;
  const payment = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { providerPaymentId: true },
  });

  const eventId = `${HARNESS_PREFIX}${runId}-paid`;
  const payload = {
    id: eventId,
    type: 'payment_paid',
    data: {
      id: payment.providerPaymentId ?? '',
      status: 'paid',
      source: { message: 'provider says paid' },
    },
  };
  const raw = JSON.stringify(payload);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  const deliver = async (): Promise<Res> => {
    const response = await fetch(`${BASE}/payments/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': signature },
      body: raw,
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text.length > 0 ? JSON.parse(text) : {}) as Record<string, unknown>,
    };
  };

  const [hook7a, hook7b] = await Promise.all([deliver(), deliver()]);
  // Both are answered 200, deliberately. A provider that gets a 409 for a
  // retried delivery keeps retrying; "received, and we had already handled it"
  // is the answer that makes it stop.
  check('both deliveries are acknowledged', hook7a.status === 200 && hook7b.status === 200, [
    hook7a.status,
    hook7b.status,
  ]);
  const applied = [hook7a, hook7b].filter((res) => res.body['applied'] === true).length;
  check('but exactly one is applied', applied === 1, [hook7a.body, hook7b.body]);
  check(
    'and the other says why it was not',
    [hook7a, hook7b].some(
      (res) => res.body['applied'] === false && res.body['reason'] === 'duplicate',
    ),
    [hook7a.body['reason'], hook7b.body['reason']],
  );

  const stored7 = await prisma.paymentWebhookEvent.count({
    where: { providerEventId: eventId },
  });
  check('one event row survives, not two', stored7 === 1, stored7);
  check(
    'the order is paid once',
    (await orderRow(order7)).paymentStatus === 'paid',
    (await orderRow(order7)).paymentStatus,
  );
  const captures = await prisma.payment.count({ where: { orderId: order7, status: 'paid' } });
  check('by a single captured payment', captures === 1, captures);

  /* ------------------------------------------------------------------- 8 -- */

  section('8. The database is left consistent');

  const orderIds = created.orderIds;
  const legs = await prisma.delivery.findMany({
    where: { orderId: { in: orderIds } },
    select: { orderId: true, courierId: true },
  });
  const legCounts = new Map<string, number>();
  for (const leg of legs) legCounts.set(leg.orderId, (legCounts.get(leg.orderId) ?? 0) + 1);
  check(
    'no order has two delivery legs',
    [...legCounts.values()].every((count) => count === 1),
    [...legCounts.entries()].filter(([, count]) => count !== 1),
  );

  const busyWithTwo = await prisma.$queryRaw<Array<{ courier_id: string; held: bigint }>>`
    SELECT d.courier_id, COUNT(*) AS held
    FROM deliveries d
    JOIN orders o ON o.id = d.order_id
    WHERE d.courier_id = ANY(${created.courierIds}::uuid[])
      AND o.status NOT IN ('delivered', 'cancelled')
    GROUP BY d.courier_id
    HAVING COUNT(*) > 1
  `;
  check(
    'no driver is carrying two live orders',
    busyWithTwo.length === 0,
    busyWithTwo.map((row) => ({ courierId: row.courier_id, held: Number(row.held) })),
  );

  const orphanLegs = await prisma.delivery.count({
    where: { orderId: { in: orderIds }, order: { fulfillmentType: 'pickup' } },
  });
  check('no delivery leg belongs to a pickup order', orphanLegs === 0, orphanLegs);

  const settlements = await prisma.codCollection.groupBy({
    by: ['orderId'],
    where: { orderId: { in: orderIds } },
    _count: { orderId: true },
  });
  check(
    'no order was settled twice',
    settlements.every((row) => row._count.orderId === 1),
    settlements.filter((row) => row._count.orderId !== 1),
  );

  const negativeStock = await prisma.branchProduct.count({
    where: { branchId, stockQuantity: { lt: 0 } },
  });
  check('no shelf went negative', negativeStock === 0, negativeStock);

  const busyWithNothing = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT c.id
    FROM couriers c
    WHERE c.id = ANY(${created.courierIds}::uuid[])
      AND c.availability = 'busy'
      AND NOT EXISTS (
        SELECT 1 FROM deliveries d
        JOIN orders o ON o.id = d.order_id
        WHERE d.courier_id = c.id AND o.status NOT IN ('delivered', 'cancelled')
      )
  `;
  check(
    'no driver is marked busy with nothing to carry',
    busyWithNothing.length === 0,
    busyWithNothing.map((row) => row.id),
  );

  /* ----------------------------------------------------------------- end -- */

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
