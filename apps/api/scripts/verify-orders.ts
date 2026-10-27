/**
 * Phase 6 exit criteria, executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:orders
 *
 * Three things are being proved here. That an order is a faithful, frozen record
 * of what was agreed. That its status can only ever move along the edges of the
 * shared state machine, and only at the hand of someone entitled to move it.
 * And - the brief's own test - that fifty simultaneous checkouts against ten
 * units of stock sell exactly ten, refuse forty, and leave the shelf at zero.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';
const CUSTOMER_PHONE = '+966555000198';
const OTP_CODE = '424242';

/** The brief's numbers: ten on the shelf, fifty shoppers, one unit each. */
const RACE_STOCK = 10;
const RACE_SHOPPERS = 50;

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
  init: { method?: string; body?: unknown; token?: string; idempotencyKey?: string } = {},
): Promise<Res> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-client': 'mobile',
  };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.idempotencyKey !== undefined) headers['idempotency-key'] = init.idempotencyKey;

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
  if (res.status !== 200)
    throw new Error(`Staff login failed for ${email}: ${JSON.stringify(res)}`);
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/**
 * Signs a customer in without an SMS by rewriting the stored hash to a code the
 * harness knows. It uses the application's own HMAC, so the real verify path
 * still runs rather than being bypassed.
 */
async function loginCustomer(): Promise<string> {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (secret === undefined) throw new Error('JWT_REFRESH_SECRET must be set to run this script');

  await prisma.otpCode.deleteMany({ where: { phone: CUSTOMER_PHONE } });

  const request = await call('/auth/otp/request', {
    method: 'POST',
    body: { phone: CUSTOMER_PHONE, purpose: 'login' },
  });
  if (request.status !== 200) throw new Error(`OTP request failed: ${JSON.stringify(request)}`);

  const codeHash = createHmac('sha256', secret)
    .update(`otp:v1:${CUSTOMER_PHONE}:${OTP_CODE}`)
    .digest('hex');

  await prisma.otpCode.updateMany({
    where: { phone: CUSTOMER_PHONE, purpose: 'login', consumedAt: null },
    data: { codeHash },
  });

  const verify = await call('/auth/otp/verify', {
    method: 'POST',
    body: { phone: CUSTOMER_PHONE, code: OTP_CODE },
  });
  if (verify.status !== 200) throw new Error(`OTP verify failed: ${JSON.stringify(verify)}`);

  return (verify.body['tokens'] as { accessToken: string }).accessToken;
}

/* ------------------------- synthetic race shoppers ------------------------ */

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Mints an access token for a seeded user.
 *
 * Fifty real OTP logins would measure the login endpoint rather than checkout,
 * and would serialise the very burst the test exists to create. The token is
 * signed with the application's own secret and points at a real session row, so
 * the auth guard still does its full job on every one of these requests.
 */
function signAccessToken(payload: {
  sub: string;
  role: string;
  branchId: string | null;
  sid: string;
}): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (secret === undefined) throw new Error('JWT_ACCESS_SECRET must be set to run this script');

  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({ ...payload, iat: issuedAt, exp: issuedAt + 15 * 60 }));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');

  return `${header}.${body}.${signature}`;
}

type Shopper = { userId: string; token: string };

/** Creates a customer, a live session and a one-line cart, ready to check out. */
async function makeShopper(
  index: number,
  branchId: string,
  productId: string,
  runId: string,
): Promise<Shopper> {
  const user = await prisma.user.create({
    data: {
      role: 'customer',
      status: 'active',
      fullName: `Race Shopper ${String(index)}`,
      phone: `+96650${runId}${String(index).padStart(2, '0')}`,
      phoneVerifiedAt: new Date(),
    },
    select: { id: true },
  });

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    select: { id: true },
  });

  await prisma.cart.create({
    data: {
      userId: user.id,
      branchId,
      items: { create: [{ productId, quantity: 1 }] },
    },
  });

  return {
    userId: user.id,
    token: signAccessToken({ sub: user.id, role: 'customer', branchId: null, sid: session.id }),
  };
}

/** Removes the synthetic shoppers, and everything they bought, from any run. */
async function purgeRaceShoppers(): Promise<void> {
  const stale = await prisma.user.findMany({
    where: { fullName: { startsWith: 'Race Shopper' } },
    select: { id: true },
  });
  if (stale.length === 0) return;

  const userIds = stale.map((row) => row.id);
  const orders = await prisma.order.findMany({
    where: { customerId: { in: userIds } },
    select: { id: true },
  });
  await deleteOrders(orders.map((row) => row.id));

  await prisma.idempotencyKey.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.cartItem.deleteMany({ where: { cart: { userId: { in: userIds } } } });
  await prisma.cart.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

/**
 * Erases orders the harness created, children first.
 *
 * The application itself never deletes an order - an order is a permanent
 * record - so this ordering exists only here, to leave the development database
 * as the script found it.
 */
async function deleteOrders(orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  await prisma.inventoryMovement.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderStatusEvent.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.delivery.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
}

/* ---------------------------------- types --------------------------------- */

type OrderBody = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  fulfillmentType: string;
  branchId: string;
  customerId: string;
  items: { productId: string; unitPrice: number; quantity: number; lineTotal: number }[];
  totals: {
    subtotal: number;
    discount: number;
    taxableAmount: number;
    vatAmount: number;
    deliveryFee: number;
    total: number;
    vatBasisPoints: number;
    pricesIncludeVat: boolean;
  };
  couponCode: string | null;
  notes: string | null;
  deliveryAddress: { street: string; recipientName: string; latitude: number } | null;
  placedAt: string;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
};

type QuoteBody = {
  totals: OrderBody['totals'];
  canCheckout: boolean;
  blockers: string[];
};

/**
 * Puts the shared branch configuration back the way this script found it.
 *
 * Held at module scope so the top-level handler can call it too. A run that
 * throws part-way through has still already opened the branch, dropped its
 * order minimum and rewritten a shelf, and leaving those changes behind quietly
 * alters what every other harness sees.
 */
let restoreEnvironment: (() => Promise<void>) | null = null;

async function main(): Promise<void> {
  console.log(`\nPhase 6 orders, state machine and concurrency verification against ${BASE}\n`);

  const runId = String(Date.now()).slice(-6);

  // A run that died mid-flight leaves its synthetic shoppers behind, and their
  // stale orders would then be counted by the concurrency assertions below.
  await purgeRaceShoppers();

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const customerToken = await loginCustomer();

  const customer = await prisma.user.findUniqueOrThrow({ where: { phone: CUSTOMER_PHONE } });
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

  const otherEmployee = await prisma.user.findFirst({
    where: { role: 'employee', branchId: otherBranch.id, deletedAt: null },
  });

  // The branch must be open and free of a floor, or every checkout below would
  // be refused for a reason this script is not testing. Both are restored from
  // the values read here, whether the run finishes or falls over.
  const originalHours = await prisma.branchHours.findMany({ where: { branchId: branch.id } });
  let originalShelf: { id: string; stockQuantity: number; isAvailable: boolean } | null = null;

  const restore = async (): Promise<void> => {
    for (const row of originalHours) {
      await prisma.branchHours.update({
        where: { id: row.id },
        data: { opensAt: row.opensAt, closesAt: row.closesAt, isClosed: row.isClosed },
      });
    }
    await prisma.branch.update({
      where: { id: branch.id },
      data: { minimumOrderAmount: branch.minimumOrderAmount },
    });
    if (originalShelf !== null) {
      await prisma.branchProduct.update({
        where: { id: originalShelf.id },
        data: {
          stockQuantity: originalShelf.stockQuantity,
          isAvailable: originalShelf.isAvailable,
        },
      });
    }
  };
  // Armed before the first mutation, not after the last one.
  restoreEnvironment = restore;

  await prisma.branchHours.updateMany({
    where: { branchId: branch.id },
    data: { opensAt: '00:00', closesAt: '23:59', isClosed: false },
  });
  await prisma.branch.update({
    where: { id: branch.id },
    data: { minimumOrderAmount: 0 },
  });

  const shelf = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: branch.id, isAvailable: true, product: { isActive: true, deletedAt: null } },
    include: { product: true },
  });
  originalShelf = {
    id: shelf.id,
    stockQuantity: shelf.stockQuantity,
    isAvailable: shelf.isAvailable,
  };
  const unitPrice = shelf.price ?? shelf.product.basePrice;
  const q = `?branchId=${branch.id}`;

  const address = await prisma.address.create({
    data: {
      userId: customer.id,
      recipientName: 'Orders Harness',
      recipientPhone: CUSTOMER_PHONE,
      city: 'Abha',
      district: 'Central',
      street: 'Harness Street',
      latitude: branch.latitude,
      longitude: branch.longitude,
    },
  });

  const resetShelf = async (quantity: number): Promise<void> => {
    await prisma.branchProduct.update({
      where: { id: shelf.id },
      data: { stockQuantity: quantity, isAvailable: true },
    });
  };

  const stockNow = async (): Promise<number> => {
    const row = await prisma.branchProduct.findUniqueOrThrow({
      where: { id: shelf.id },
      select: { stockQuantity: true },
    });
    return row.stockQuantity;
  };

  const fillCart = async (quantity: number): Promise<void> => {
    await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
    await call(`/cart/items${q}`, {
      method: 'POST',
      token: customerToken,
      body: { productId: shelf.productId, quantity },
    });
  };

  const placeOrder = async (
    overrides: Record<string, unknown> = {},
    // Annotated, or the default would narrow the parameter to randomUUID's own
    // template-literal type and refuse the named keys used further down.
    key: string = randomUUID(),
  ): Promise<Res> =>
    call('/orders/checkout', {
      method: 'POST',
      token: customerToken,
      idempotencyKey: key,
      body: {
        branchId: branch.id,
        fulfillmentType: 'delivery',
        addressId: address.id,
        paymentMethod: 'cod',
        ...overrides,
      },
    });

  const actAs = async (
    token: string,
    orderId: string,
    body: Record<string, unknown>,
  ): Promise<Res> => call(`/orders/manage/${orderId}/actions`, { method: 'POST', token, body });

  await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
  await resetShelf(500);

  /* -------------------------------- checkout ------------------------------- */
  console.log('checkout');

  const noKey = await call('/orders/checkout', {
    method: 'POST',
    token: customerToken,
    body: {
      branchId: branch.id,
      fulfillmentType: 'delivery',
      addressId: address.id,
      paymentMethod: 'cod',
    },
  });
  check(
    'checkout without an idempotency key is refused',
    noKey.status === 400 && noKey.body['code'] === 'IDEMPOTENCY_KEY_REQUIRED',
    noKey.body,
  );

  const emptyCart = await placeOrder();
  check(
    'an empty basket cannot become an order',
    emptyCart.status === 409 && emptyCart.body['code'] === 'CART_EMPTY',
    emptyCart.body,
  );

  await fillCart(3);

  const quoteRes = await call('/cart/quote', {
    method: 'POST',
    token: customerToken,
    body: { branchId: branch.id, fulfillmentType: 'delivery', addressId: address.id },
  });
  const quote = quoteRes.body as unknown as QuoteBody;
  check('the basket can be quoted before it is bought', quote.canCheckout, quote.blockers);

  const stockBefore = await stockNow();
  const firstKey = randomUUID();
  const placed = await placeOrder({ notes: 'Leave at reception' }, firstKey);
  const order = placed.body as unknown as OrderBody;
  check('a healthy basket becomes an order', placed.status === 201, placed.body);
  check('a new order starts pending', order.status === 'pending', order.status);
  check('nothing is ever born paid', order.paymentStatus === 'pending', order.paymentStatus);
  check(
    'the order is numbered, not merely identified',
    /^JM-\d{4}-\d{6}$/.test(order.orderNumber),
    order.orderNumber,
  );
  check('the order belongs to the customer who placed it', order.customerId === customer.id);
  check(
    'the order carries the quoted total, to the halala',
    order.totals.total === quote.totals.total,
    { order: order.totals.total, quote: quote.totals.total },
  );
  check(
    'every line is priced by the server',
    order.items.every((line) => line.unitPrice === unitPrice),
    order.items,
  );
  check(
    'the line total is the unit price times the quantity',
    order.items.every((line) => line.lineTotal === line.unitPrice * line.quantity),
    order.items,
  );
  check('the note the customer left is kept', order.notes === 'Leave at reception');

  check(
    'the stock leaves the shelf as the order is created',
    (await stockNow()) === stockBefore - 3,
    { before: stockBefore, after: await stockNow() },
  );

  const movements = await prisma.inventoryMovement.findMany({
    where: { orderId: order.id, reason: 'order_placed' },
  });
  check(
    'the ledger records the withdrawal, not just the balance',
    movements.length === 1 && movements[0]?.delta === -3,
    movements.map((m) => ({ delta: m.delta, reason: m.reason })),
  );

  const emptiedCart = await call(`/cart${q}`, { token: customerToken });
  check(
    'the basket is consumed, so it cannot be bought twice',
    (emptiedCart.body as { items: unknown[] }).items.length === 0,
    emptiedCart.body,
  );

  /* ------------------------------ the snapshot ----------------------------- */
  console.log('\nthe order as a frozen record');

  check(
    'the delivery address is copied onto the order',
    order.deliveryAddress?.street === 'Harness Street',
    order.deliveryAddress,
  );

  await prisma.address.update({
    where: { id: address.id },
    data: { street: 'Renamed After The Fact' },
  });
  const afterRename = await call(`/orders/${order.id}`, { token: customerToken });
  check(
    'editing the saved address does not rewrite a placed order',
    (afterRename.body as unknown as OrderBody).deliveryAddress?.street === 'Harness Street',
    (afterRename.body as unknown as OrderBody).deliveryAddress,
  );

  const originalName = shelf.product.nameAr;
  await prisma.product.update({
    where: { id: shelf.productId },
    data: { nameAr: 'اسم مختلف تماما' },
  });
  const afterProductRename = await call(`/orders/${order.id}`, { token: customerToken });
  check(
    'renaming a product does not rewrite what was bought',
    (afterProductRename.body as unknown as OrderBody).items[0]?.unitPrice === unitPrice,
    (afterProductRename.body as unknown as OrderBody).items[0],
  );
  await prisma.product.update({
    where: { id: shelf.productId },
    data: { nameAr: originalName },
  });

  const vatBefore = order.totals.vatBasisPoints;
  await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token: adminToken,
    body: { value: vatBefore === 500 ? 1500 : 500 },
  });
  const afterVatChange = await call(`/orders/${order.id}`, { token: customerToken });
  check(
    'a later VAT change does not apply retroactively',
    (afterVatChange.body as unknown as OrderBody).totals.vatBasisPoints === vatBefore,
    (afterVatChange.body as unknown as OrderBody).totals,
  );
  await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token: adminToken,
    body: { value: vatBefore },
  });

  /* ------------------------------ idempotency ------------------------------ */
  console.log('\nidempotency');

  const replay = await placeOrder({ notes: 'Leave at reception' }, firstKey);
  check('replaying a key returns the first answer', replay.status === 201, replay.status);
  check(
    'and returns the same order, not a second one',
    (replay.body as unknown as OrderBody).id === order.id,
    { first: order.id, replay: (replay.body as unknown as OrderBody).id },
  );
  check(
    'the shelf is not charged twice for a replay',
    (await stockNow()) === stockBefore - 3,
    await stockNow(),
  );

  const conflicting = await placeOrder({ notes: 'A completely different order' }, firstKey);
  check(
    'the same key with a different body is a conflict, not a replay',
    conflicting.status === 409 && conflicting.body['code'] === 'IDEMPOTENCY_KEY_CONFLICT',
    conflicting.body,
  );

  await fillCart(1);
  const drifted = await placeOrder({ expectedTotal: 1 });
  check(
    'a total the server disagrees with aborts the order',
    drifted.status === 409 && drifted.body['code'] === 'PRICE_CHANGED',
    drifted.body,
  );

  // The same key and the same body, once with an empty basket and once with a
  // full one. A key held by an attempt that failed must be usable again, or a
  // customer would be locked out of retrying by their own unsuccessful order.
  const retryKey = `retry-after-failure-${runId}`;
  await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
  const failedAttempt = await placeOrder({}, retryKey);
  check(
    'an attempt that fails does not keep the order',
    failedAttempt.status === 409 && failedAttempt.body['code'] === 'CART_EMPTY',
    failedAttempt.body,
  );

  await fillCart(1);
  const retryAfterFailure = await placeOrder({}, retryKey);
  check(
    'and its key can be used again once the problem is fixed',
    retryAfterFailure.status === 201,
    retryAfterFailure.body,
  );

  /* ------------------------------ authorisation ---------------------------- */
  console.log('\nwho may see and touch an order');

  const anonymous = await call(`/orders/${order.id}`);
  check('an order is never readable without a token', anonymous.status === 401, anonymous.status);

  const staffAsCustomer = await call('/orders', { token: employeeToken });
  check(
    'staff have no customer order list',
    staffAsCustomer.status === 403,
    staffAsCustomer.status,
  );

  const customerAsStaff = await call('/orders/manage', { token: customerToken });
  check(
    'a customer cannot read the branch queue',
    customerAsStaff.status === 403,
    customerAsStaff.status,
  );

  const customerActs = await actAs(customerToken, order.id, { action: 'accept' });
  check(
    'a customer cannot accept their own order',
    customerActs.status === 403,
    customerActs.status,
  );

  const strangerOrder = await prisma.order.findFirst({
    where: { customerId: { not: customer.id } },
    select: { id: true },
  });
  if (strangerOrder !== null) {
    const stolen = await call(`/orders/${strangerOrder.id}`, { token: customerToken });
    check(
      "another customer's order reads as missing, not forbidden",
      stolen.status === 404,
      stolen.status,
    );
  }

  if (otherEmployee?.email != null) {
    const otherToken = await loginStaff(otherEmployee.email);
    const crossBranch = await call(`/orders/manage/${order.id}`, { token: otherToken });
    check(
      'an employee cannot read another branch\u2019s order',
      crossBranch.status === 403,
      crossBranch.status,
    );
    const crossBranchAct = await actAs(otherToken, order.id, { action: 'accept' });
    check('nor act on it', crossBranchAct.status === 403, crossBranchAct.status);
  }

  const staffSees = await call(`/orders/manage/${order.id}`, { token: employeeToken });
  check('the branch employee can read the order', staffSees.status === 200, staffSees.status);

  const queue = await call('/orders/manage?status=pending', { token: employeeToken });
  check(
    'the branch queue is scoped to the branch',
    (queue.body['items'] as OrderBody[]).every((row) => row.branchId === branch.id),
    queue.status,
  );

  /* ----------------------------- state machine ----------------------------- */
  console.log('\nthe state machine');

  const actions = await call(`/orders/manage/${order.id}/actions`, { token: employeeToken });
  const offered = actions.body['items'] as string[];
  check(
    'a pending order offers exactly accept and cancel',
    offered.length === 2 && offered.includes('accept') && offered.includes('cancel'),
    offered,
  );

  const skipAhead = await actAs(employeeToken, order.id, { action: 'mark_delivered' });
  check(
    'an order cannot skip to delivered',
    skipAhead.status === 409 && skipAhead.body['code'] === 'ILLEGAL_STATUS_TRANSITION',
    skipAhead.body,
  );

  const madeUp = await actAs(employeeToken, order.id, { action: 'teleport' });
  check('an invented action is rejected by the schema', madeUp.status === 422, madeUp.status);

  const walk = ['accept', 'start_preparing', 'mark_ready', 'request_store_delivery'] as const;
  const expectedStatus = ['confirmed', 'preparing', 'ready', 'delivery_requested'] as const;

  for (const [index, action] of walk.entries()) {
    const step = await actAs(employeeToken, order.id, { action });
    check(
      `${action} moves the order to ${expectedStatus[index] ?? ''}`,
      step.status === 200 && (step.body as unknown as OrderBody).status === expectedStatus[index],
      step.body,
    );
  }

  const withoutCourier = await actAs(employeeToken, order.id, { action: 'mark_courier_assigned' });
  check(
    'dispatch must name the courier carrying the order',
    withoutCourier.status === 422,
    withoutCourier.body,
  );

  const foreignCourier = await prisma.courier.create({
    data: {
      branchId: otherBranch.id,
      name: 'Foreign Courier',
      phone: `+96651${runId}01`,
    },
  });
  const wrongBranchCourier = await actAs(employeeToken, order.id, {
    action: 'mark_courier_assigned',
    courierId: foreignCourier.id,
  });
  // 409 and a named reason rather than a bare 404. The courier plainly exists -
  // the dispatcher can see them in the picker - so hiding behind "not found"
  // would leave an employee staring at a driver they cannot use and no way to
  // learn why. `assignableForOrder` is built to say "belongs to another branch"
  // out loud for exactly this reason.
  check(
    'a courier from another branch is not this branch\u2019s to dispatch',
    wrongBranchCourier.status === 409 &&
      wrongBranchCourier.body['code'] === 'DRIVER_BRANCH_MISMATCH',
    wrongBranchCourier.body,
  );

  const courier = await prisma.courier.create({
    data: {
      branchId: branch.id,
      name: 'Harness Courier',
      phone: `+96651${runId}02`,
    },
  });
  const assigned = await actAs(employeeToken, order.id, {
    action: 'mark_courier_assigned',
    courierId: courier.id,
  });
  check(
    'the employee records who is carrying it',
    assigned.status === 200 &&
      (assigned.body as unknown as OrderBody).status === 'courier_assigned',
    assigned.body,
  );

  const delivery = await prisma.delivery.findUnique({ where: { orderId: order.id } });
  check(
    'the delivery leg names the courier',
    delivery?.courierId === courier.id && delivery.assignedAt !== null,
    delivery,
  );

  for (const [action, status] of [
    ['mark_picked_up', 'picked_up'],
    ['mark_out_for_delivery', 'out_for_delivery'],
    ['mark_delivered', 'delivered'],
  ] as const) {
    const step = await actAs(employeeToken, order.id, { action });
    check(
      `${action} moves the order to ${status}`,
      step.status === 200 && (step.body as unknown as OrderBody).status === status,
      step.body,
    );
  }

  const delivered = await call(`/orders/${order.id}`, { token: customerToken });
  const deliveredOrder = delivered.body as unknown as OrderBody;
  // Still `pending`, and that is the point rather than an oversight. This
  // assertion used to expect `paid`, back when the delivered transition flipped
  // a cash order itself. `collectsCashOnDelivery` explains why that was wrong:
  // the customer handing over notes and the business having the money are two
  // facts that come apart - the driver who is robbed, the driver who goes home
  // with the float in their jacket - and merging them left the outstanding cash
  // list permanently reading zero. The notes are now a debt against the driver,
  // and `paymentStatus` moves when the branch reconciles at the till.
  check(
    'the cash is a debt, not a payment, until the branch reconciles',
    deliveredOrder.paymentStatus === 'pending',
    deliveredOrder.paymentStatus,
  );

  const collection = await prisma.codCollection.findUnique({ where: { orderId: order.id } });
  check(
    'and the notes are filed against the driver who took them',
    collection?.courierId === courier.id &&
      collection.collectedAmount === deliveredOrder.totals.total &&
      collection.status === 'collected',
    collection,
  );
  check('and the delivery is timestamped', deliveredOrder.deliveredAt !== null);

  const afterDelivered = await actAs(employeeToken, order.id, { action: 'cancel', reason: 'oops' });
  check(
    'a delivered order is final',
    afterDelivered.status === 409 && afterDelivered.body['code'] === 'ORDER_ALREADY_TERMINAL',
    afterDelivered.body,
  );

  const history = await call(`/orders/manage/${order.id}/history`, { token: employeeToken });
  const events = history.body['items'] as { fromStatus: string | null; toStatus: string }[];
  // Eight transitions, plus the birth of the order itself.
  check(
    'every step left an audit trail',
    events.length === 9 && events[0]?.fromStatus === null && events[0].toStatus === 'pending',
    events.map((e) => `${e.fromStatus ?? 'new'}->${e.toStatus}`),
  );
  check(
    'the trail ends where the order did',
    events[events.length - 1]?.toStatus === 'delivered',
    events[events.length - 1],
  );

  /* ----------------------------- card payments ----------------------------- */
  console.log('\npayment status is not invented');

  await fillCart(1);
  // mada runs on the card rail, so it is a `card` order as far as the API is
  // concerned: settlement is confirmed by the provider, never at the door.
  const cardPlaced = await placeOrder({ paymentMethod: 'card' });
  check('a card order can be placed', cardPlaced.status === 201, cardPlaced.body);
  const cardOrder = cardPlaced.body as unknown as OrderBody;
  for (const action of [
    'accept',
    'start_preparing',
    'mark_ready',
    'request_store_delivery',
  ] as const) {
    await actAs(employeeToken, cardOrder.id, { action });
  }
  await actAs(employeeToken, cardOrder.id, {
    action: 'mark_courier_assigned',
    courierId: courier.id,
  });
  await actAs(employeeToken, cardOrder.id, { action: 'mark_picked_up' });
  await actAs(employeeToken, cardOrder.id, { action: 'mark_out_for_delivery' });
  const cardDelivered = await actAs(employeeToken, cardOrder.id, { action: 'mark_delivered' });
  check(
    'an unconfirmed card order arriving at the door stays unpaid',
    (cardDelivered.body as unknown as OrderBody).paymentStatus === 'pending',
    (cardDelivered.body as unknown as OrderBody).paymentStatus,
  );

  /* ------------------------------ cancellation ----------------------------- */
  console.log('\ncancellation and restock');

  await fillCart(1);
  const stockBeforeCancel = await stockNow();
  const toCancel = (await placeOrder()).body as unknown as OrderBody;
  check(
    'placing the order takes the stock',
    (await stockNow()) === stockBeforeCancel - 1,
    await stockNow(),
  );

  const cancelled = await call(`/orders/${toCancel.id}/cancel`, {
    method: 'POST',
    token: customerToken,
    body: { reason: 'Changed my mind' },
  });
  check(
    'a customer may call off an order they have only just placed',
    cancelled.status === 200 && (cancelled.body as unknown as OrderBody).status === 'cancelled',
    cancelled.body,
  );
  check(
    'the reason is kept',
    (cancelled.body as unknown as OrderBody).cancellationReason === 'Changed my mind',
  );
  check('and the stock goes back on the shelf', (await stockNow()) === stockBeforeCancel, {
    expected: stockBeforeCancel,
    got: await stockNow(),
  });

  const returned = await prisma.inventoryMovement.findMany({
    where: { orderId: toCancel.id, reason: 'order_cancelled' },
  });
  check(
    'the return is a ledger entry of its own, not an erasure',
    returned.length === 1 && returned[0]?.delta === 1,
    returned.map((m) => ({ delta: m.delta })),
  );

  const cancelTwice = await call(`/orders/${toCancel.id}/cancel`, {
    method: 'POST',
    token: customerToken,
    body: { reason: 'again' },
  });
  check(
    'a cancelled order cannot be cancelled again',
    cancelTwice.status === 409,
    cancelTwice.body,
  );
  check(
    'so the stock is never returned twice',
    (await stockNow()) === stockBeforeCancel,
    await stockNow(),
  );

  await fillCart(1);
  const beingPrepared = (await placeOrder()).body as unknown as OrderBody;
  await actAs(employeeToken, beingPrepared.id, { action: 'accept' });
  await actAs(employeeToken, beingPrepared.id, { action: 'start_preparing' });
  const tooLate = await call(`/orders/${beingPrepared.id}/cancel`, {
    method: 'POST',
    token: customerToken,
    body: { reason: 'too late' },
  });
  check(
    'once the branch has started, cancelling is a staff decision',
    tooLate.status === 409 && tooLate.body['code'] === 'ORDER_NOT_CANCELLABLE',
    tooLate.body,
  );

  const staffCancelNoReason = await actAs(employeeToken, beingPrepared.id, { action: 'cancel' });
  check(
    'staff must say why they are cancelling',
    staffCancelNoReason.status === 422,
    staffCancelNoReason.body,
  );

  const stockBeforeStaffCancel = await stockNow();
  const staffCancel = await actAs(employeeToken, beingPrepared.id, {
    action: 'cancel',
    reason: 'Out of stock in the back room',
  });
  check(
    'staff can cancel an order already in preparation',
    staffCancel.status === 200 && (staffCancel.body as unknown as OrderBody).status === 'cancelled',
    staffCancel.body,
  );
  check(
    'and that also returns the stock',
    (await stockNow()) === stockBeforeStaffCancel + 1,
    await stockNow(),
  );

  /* --------------------------- cancellation window ------------------------- */
  console.log('\nthe cancellation window');

  await call('/settings/manage/orders.cancellation_window_minutes', {
    method: 'PUT',
    token: adminToken,
    body: { value: 15 },
  });

  await fillCart(1);
  const stale = (await placeOrder()).body as unknown as OrderBody;
  await prisma.order.update({
    where: { id: stale.id },
    data: { placedAt: new Date(Date.now() - 60 * 60 * 1000) },
  });
  const tooOld = await call(`/orders/${stale.id}/cancel`, {
    method: 'POST',
    token: customerToken,
    body: { reason: 'an hour later' },
  });
  check(
    'an order left for an hour is past the customer\u2019s window',
    tooOld.status === 409 && tooOld.body['code'] === 'ORDER_NOT_CANCELLABLE',
    tooOld.body,
  );
  check(
    'and the message says how long the window was',
    typeof tooOld.body['message'] === 'string' && tooOld.body['message'].includes('15'),
    tooOld.body['message'],
  );

  await call('/settings/manage/orders.cancellation_window_minutes', {
    method: 'PUT',
    token: adminToken,
    body: { value: 0 },
  });
  const withinNoWindow = await call(`/orders/${stale.id}/cancel`, {
    method: 'POST',
    token: customerToken,
    body: { reason: 'window switched off' },
  });
  check(
    'a zero window means no time limit, not no time at all',
    withinNoWindow.status === 200,
    withinNoWindow.body,
  );

  /* ------------------------------- concurrency ----------------------------- */
  console.log(
    `\nconcurrency: ${String(RACE_SHOPPERS)} simultaneous checkouts against ${String(RACE_STOCK)} units`,
  );

  await resetShelf(RACE_STOCK);

  const shoppers: Shopper[] = [];
  for (let index = 0; index < RACE_SHOPPERS; index += 1) {
    shoppers.push(await makeShopper(index, branch.id, shelf.productId, runId));
  }

  const results = await Promise.all(
    shoppers.map(async (shopper) =>
      call('/orders/checkout', {
        method: 'POST',
        token: shopper.token,
        idempotencyKey: randomUUID(),
        body: {
          branchId: branch.id,
          fulfillmentType: 'pickup',
          paymentMethod: 'cod',
        },
      }),
    ),
  );

  const created = results.filter((res) => res.status === 201);
  const refused = results.filter((res) => res.status === 409);
  const other = results.filter((res) => res.status !== 201 && res.status !== 409);

  check(
    `exactly ${String(RACE_STOCK)} checkouts succeed`,
    created.length === RACE_STOCK,
    created.length,
  );
  check(
    `the other ${String(RACE_SHOPPERS - RACE_STOCK)} are refused with a 409`,
    refused.length === RACE_SHOPPERS - RACE_STOCK,
    refused.length,
  );
  check(
    'no request fails for any other reason',
    other.length === 0,
    other.map((res) => ({ status: res.status, code: res.body['code'] })),
  );
  check(
    'the refusal explains that the stock ran out',
    refused.every((res) => res.body['code'] === 'INSUFFICIENT_STOCK'),
    [...new Set(refused.map((res) => res.body['code']))],
  );
  check('the shelf lands at exactly zero', (await stockNow()) === 0, await stockNow());
  check('the shelf is never driven negative', (await stockNow()) >= 0, await stockNow());

  const raceOrders = await prisma.order.count({
    where: { customerId: { in: shoppers.map((s) => s.userId) } },
  });
  check(
    `only ${String(RACE_STOCK)} orders exist afterwards`,
    raceOrders === RACE_STOCK,
    raceOrders,
  );

  const raceNumbers = await prisma.order.findMany({
    where: { customerId: { in: shoppers.map((s) => s.userId) } },
    select: { orderNumber: true },
  });
  check(
    'no two orders were handed the same number',
    new Set(raceNumbers.map((row) => row.orderNumber)).size === raceOrders,
    raceNumbers.length,
  );

  const takenTotal = await prisma.inventoryMovement.aggregate({
    where: {
      branchId: branch.id,
      productId: shelf.productId,
      reason: 'order_placed',
      order: { customerId: { in: shoppers.map((s) => s.userId) } },
    },
    _sum: { delta: true },
  });
  check(
    'the ledger accounts for every unit that left',
    takenTotal._sum.delta === -RACE_STOCK,
    takenTotal._sum.delta,
  );

  /* -------------------------------- cleanup ------------------------------- */

  const raceUserIds = shoppers.map((s) => s.userId);
  const harnessOrders = await prisma.order.findMany({
    where: { customerId: { in: [customer.id, ...raceUserIds] } },
    select: { id: true },
  });
  await deleteOrders(harnessOrders.map((row) => row.id));

  await prisma.courier.deleteMany({ where: { id: { in: [courier.id, foreignCourier.id] } } });
  await prisma.idempotencyKey.deleteMany({
    where: { userId: { in: [customer.id, ...raceUserIds] } },
  });
  await prisma.cartItem.deleteMany({
    where: { cart: { userId: { in: [customer.id, ...raceUserIds] } } },
  });
  await prisma.cart.deleteMany({ where: { userId: { in: raceUserIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: raceUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: raceUserIds } } });
  await prisma.address.deleteMany({ where: { userId: customer.id } });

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
      console.error('Branch configuration restored.');
    } catch (restoreError: unknown) {
      console.error('Could not restore branch configuration:', restoreError);
    }
  }
  await prisma.$disconnect();
  process.exit(1);
});
