/**
 * Phase 7 exit criteria, executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:payments
 *
 * The claim under test is that this application never decides on its own that
 * money has moved. A payment is started from the order's own total, and the only
 * thing that can settle it is a signed message from the provider. That message
 * is checked three times over - the signature is real, the event has not been
 * seen before, and the status it announces moves the payment forwards - and a
 * message failing any of those is acknowledged and ignored rather than obeyed.
 *
 * Refunds are held to the same standard from the other direction: the sum of
 * what is given back may never exceed what was actually collected.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';
const CUSTOMER_PHONE = '+966555000197';
const OTP_CODE = '424242';

/** Marks the synthetic second customer, so a dead run can be swept up later. */
const ONLOOKER_NAME = 'Payments Onlooker';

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

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Mints an access token for a seeded user, pointing at a real session row so the
 * auth guard still does its full job. Used only for the second customer, who
 * exists to prove that one shopper cannot pay for another's order.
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

/* --------------------------------- webhooks -------------------------------- */

type WebhookRes = Res & { raw: string };

/**
 * Delivers a webhook the way the provider would.
 *
 * The signature is computed over the exact string that is sent, because that is
 * what the server verifies. Serialising twice would produce two different
 * strings and make a genuine signature fail for no good reason.
 */
async function postWebhook(payload: unknown, signature?: string): Promise<WebhookRes> {
  const raw = JSON.stringify(payload);
  const secret = process.env.MOYASAR_WEBHOOK_SECRET;
  if (secret === undefined)
    throw new Error('MOYASAR_WEBHOOK_SECRET must be set to run this script');

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const header = signature ?? createHmac('sha256', secret).update(raw).digest('hex');
  if (header.length > 0) headers['x-signature'] = header;

  const response = await fetch(`${BASE}/payments/webhook`, { method: 'POST', headers, body: raw });
  const text = await response.text();
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : {};

  return { status: response.status, body: parsed as Record<string, unknown>, raw };
}

/** The envelope Moyasar sends, which the mock provider deliberately imitates. */
function paymentEvent(eventId: string, providerPaymentId: string, status: string): unknown {
  return {
    id: eventId,
    type: `payment_${status}`,
    data: { id: providerPaymentId, status, source: { message: `provider says ${status}` } },
  };
}

/* ---------------------------------- types ---------------------------------- */

type OrderBody = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  totals: { total: number };
};

type IntentBody = {
  paymentId: string;
  orderId: string;
  method: string;
  amount: number;
  currency: string;
  provider: string;
  status: string;
  redirectUrl: string | null;
  publishableKey: string | null;
};

type RefundBody = {
  id: string;
  amount: number;
  status: string;
  providerRefundId: string | null;
  processedAt: string | null;
};

/**
 * Puts the shared branch configuration back the way this script found it.
 *
 * Held at module scope so the top-level handler can call it too: a run that
 * throws part-way through has still opened the branch, dropped its order minimum
 * and rewritten a shelf, and leaving those behind quietly alters what every
 * other harness sees.
 */
let restoreEnvironment: (() => Promise<void>) | null = null;

async function main(): Promise<void> {
  console.log(`\nPhase 7 payments, webhooks and refunds verification against ${BASE}\n`);

  const runId = String(Date.now()).slice(-8);
  const eventId = (suffix: string): string => `evt_${runId}_${suffix}`;

  await purgeOnlookers();

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const customerToken = await loginCustomer();

  const customer = await prisma.user.findUniqueOrThrow({ where: { phone: CUSTOMER_PHONE } });
  const branch = await prisma.branch.findFirstOrThrow({
    where: { deletedAt: null, isActive: true },
  });
  const employee = await prisma.user.findFirstOrThrow({
    where: { role: 'employee', branchId: branch.id, deletedAt: null },
  });
  const employeeToken = await loginStaff(employee.email ?? '');

  // The branch must be open and free of a floor, or every checkout below would
  // be refused for a reason this script is not testing.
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
  await prisma.branch.update({ where: { id: branch.id }, data: { minimumOrderAmount: 0 } });

  const shelf = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: branch.id, isAvailable: true, product: { isActive: true, deletedAt: null } },
    include: { product: true },
  });
  originalShelf = {
    id: shelf.id,
    stockQuantity: shelf.stockQuantity,
    isAvailable: shelf.isAvailable,
  };
  await prisma.branchProduct.update({
    where: { id: shelf.id },
    data: { stockQuantity: 500, isAvailable: true },
  });

  const q = `?branchId=${branch.id}`;

  const address = await prisma.address.create({
    data: {
      userId: customer.id,
      recipientName: 'Payments Harness',
      recipientPhone: CUSTOMER_PHONE,
      city: 'Abha',
      district: 'Central',
      street: 'Harness Street',
      latitude: branch.latitude,
      longitude: branch.longitude,
    },
  });

  /** A second shopper, who owns nothing and may therefore pay for nothing. */
  const onlooker = await prisma.user.create({
    data: {
      role: 'customer',
      status: 'active',
      fullName: ONLOOKER_NAME,
      phone: `+96650${runId}`,
      phoneVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  const onlookerSession = await prisma.session.create({
    data: {
      userId: onlooker.id,
      refreshTokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    select: { id: true },
  });
  const onlookerToken = signAccessToken({
    sub: onlooker.id,
    role: 'customer',
    branchId: null,
    sid: onlookerSession.id,
  });

  const placeOrder = async (paymentMethod: string): Promise<OrderBody> => {
    await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
    await call(`/cart/items${q}`, {
      method: 'POST',
      token: customerToken,
      body: { productId: shelf.productId, quantity: 1 },
    });

    const res = await call('/orders/checkout', {
      method: 'POST',
      token: customerToken,
      idempotencyKey: randomUUID(),
      body: {
        branchId: branch.id,
        fulfillmentType: 'delivery',
        addressId: address.id,
        paymentMethod,
      },
    });
    if (res.status !== 201) throw new Error(`Checkout failed: ${JSON.stringify(res)}`);
    return res.body as unknown as OrderBody;
  };

  const startPayment = async (
    orderId: string,
    body: Record<string, unknown> = {},
    key: string = randomUUID(),
    token = customerToken,
  ): Promise<Res> =>
    call(`/orders/${orderId}/payments`, { method: 'POST', token, idempotencyKey: key, body });

  const paymentRow = async (paymentId: string) =>
    prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });

  const orderRow = async (orderId: string) =>
    prisma.order.findUniqueOrThrow({ where: { id: orderId } });

  /* ----------------------------- starting a payment ---------------------------- */
  console.log('starting a payment');

  const cashOrder = await placeOrder('cod');
  const cashIntent = await startPayment(cashOrder.id);
  check(
    'a cash order has nothing to pay online',
    cashIntent.status === 400 && cashIntent.body['code'] === 'PAYMENT_METHOD_UNAVAILABLE',
    cashIntent.body,
  );

  const cardOrder = await placeOrder('card');
  check('a card order starts unpaid', cardOrder.paymentStatus === 'pending', cardOrder);

  const noKey = await call(`/orders/${cardOrder.id}/payments`, {
    method: 'POST',
    token: customerToken,
    body: {},
  });
  check(
    'starting a payment without an idempotency key is refused',
    noKey.status === 400 && noKey.body['code'] === 'IDEMPOTENCY_KEY_REQUIRED',
    noKey.body,
  );

  const intentKey = randomUUID();
  const created = await startPayment(cardOrder.id, {}, intentKey);
  check('a payment intent is created', created.status === 201, created.body);

  const intent = created.body as unknown as IntentBody;
  check('the amount is the order total, in halalas', intent.amount === cardOrder.totals.total, {
    intent: intent.amount,
    order: cardOrder.totals.total,
  });
  check('the currency is SAR', intent.currency === 'SAR', intent.currency);
  check('the intent starts pending', intent.status === 'pending', intent.status);
  check('the configured provider is named', intent.provider === 'mock', intent.provider);
  check('the client is given somewhere to go', intent.redirectUrl !== null, intent.redirectUrl);
  check(
    'a publishable key is offered, never the secret one',
    intent.publishableKey === 'pk_test_mock',
    intent.publishableKey,
  );

  const stored = await paymentRow(intent.paymentId);
  check('the provider named the attempt', stored.providerPaymentId !== null, stored.providerStatus);

  const replay = await startPayment(cardOrder.id, {}, intentKey);
  check(
    'replaying the key returns the same intent rather than a second charge',
    replay.status === 201 && (replay.body as unknown as IntentBody).paymentId === intent.paymentId,
    replay.body,
  );

  const attempts = await prisma.payment.count({ where: { orderId: cardOrder.id } });
  check('the replay created no second attempt', attempts === 1, attempts);

  // The schema has no amount field at all, so a client naming one is ignored
  // rather than obeyed. Proving it is cheap and the failure would be expensive.
  const dictatedOrder = await placeOrder('card');
  const dictated = await startPayment(dictatedOrder.id, { amount: 1 });
  check(
    'a client cannot name its own price',
    dictated.status === 201 &&
      (dictated.body as unknown as IntentBody).amount === dictatedOrder.totals.total,
    dictated.body,
  );

  const foreign = await startPayment(cardOrder.id, {}, randomUUID(), onlookerToken);
  check("another customer cannot pay someone else's order", foreign.status === 404, foreign.body);

  const staffIntent = await startPayment(cardOrder.id, {}, randomUUID(), employeeToken);
  check('staff have no business starting a payment', staffIntent.status === 403, staffIntent.body);

  const listed = await call(`/orders/${cardOrder.id}/payments`, { token: customerToken });
  check(
    'the customer can see their own attempts',
    listed.status === 200 && (listed.body['items'] as unknown[]).length === 1,
    listed.body,
  );
  check(
    'the raw provider payload is never handed to the client',
    !Object.prototype.hasOwnProperty.call(
      (listed.body['items'] as Record<string, unknown>[])[0],
      'rawPayload',
    ),
  );

  const foreignList = await call(`/orders/${cardOrder.id}/payments`, { token: onlookerToken });
  check('another customer cannot read the attempts', foreignList.status === 404, foreignList.body);

  /* --------------------------- the webhook settles ---------------------------- */
  console.log('\nthe webhook is the only thing that settles a payment');

  const providerId = stored.providerPaymentId ?? '';

  const unsigned = await postWebhook(paymentEvent(eventId('a'), providerId, 'paid'), '');
  check(
    'an unsigned webhook is refused',
    unsigned.status === 401 && unsigned.body['code'] === 'WEBHOOK_SIGNATURE_INVALID',
    unsigned.body,
  );

  const forged = await postWebhook(
    paymentEvent(eventId('b'), providerId, 'paid'),
    createHmac('sha256', 'not-the-secret').update('anything').digest('hex'),
  );
  check(
    'a forged signature is refused',
    forged.status === 401 && forged.body['code'] === 'WEBHOOK_SIGNATURE_INVALID',
    forged.body,
  );

  const stillPending = await paymentRow(intent.paymentId);
  check(
    'a rejected webhook changed nothing',
    stillPending.status === 'pending',
    stillPending.status,
  );

  const noRows = await prisma.paymentWebhookEvent.count({
    where: { providerEventId: { in: [eventId('a'), eventId('b')] } },
  });
  check('an unauthenticated caller cannot write rows', noRows === 0, noRows);

  const unreadable = await postWebhook({
    id: eventId('c'),
    type: 'payment_chewed',
    data: { id: providerId, status: 'chewed_by_the_dog' },
  });
  check(
    'a signed message we cannot read is acknowledged, not obeyed',
    unreadable.status === 200 &&
      unreadable.body['applied'] === false &&
      unreadable.body['reason'] === 'unreadable',
    unreadable.body,
  );

  const stranger = await postWebhook(paymentEvent(eventId('d'), `mock_${randomUUID()}`, 'paid'));
  check(
    'a webhook for a payment we do not have is acknowledged and recorded',
    stranger.status === 200 &&
      stranger.body['applied'] === false &&
      stranger.body['reason'] === 'unknown_payment',
    stranger.body,
  );

  const paidEvent = paymentEvent(eventId('paid'), providerId, 'paid');
  const settled = await postWebhook(paidEvent);
  check(
    'a signed payment event settles the payment',
    settled.status === 200 && settled.body['applied'] === true,
    settled.body,
  );

  const afterPaid = await paymentRow(intent.paymentId);
  check('the payment is paid', afterPaid.status === 'paid', afterPaid.status);
  check('the moment of payment is recorded', afterPaid.paidAt !== null, afterPaid.paidAt);
  check(
    'the provider wording is kept',
    afterPaid.providerStatus === 'paid',
    afterPaid.providerStatus,
  );
  check('the payload is retained for disputes', afterPaid.rawPayload !== null);

  const paidOrder = await orderRow(cardOrder.id);
  check(
    'the order follows the payment',
    paidOrder.paymentStatus === 'paid',
    paidOrder.paymentStatus,
  );

  const duplicate = await postWebhook(paidEvent);
  check(
    'the same event delivered twice is recognised as a duplicate',
    duplicate.status === 200 &&
      duplicate.body['applied'] === false &&
      duplicate.body['reason'] === 'duplicate',
    duplicate.body,
  );

  const oneEvent = await prisma.paymentWebhookEvent.count({
    where: { providerEventId: eventId('paid') },
  });
  check('the duplicate was not stored twice', oneEvent === 1, oneEvent);

  const late = await postWebhook(paymentEvent(eventId('late'), providerId, 'authorized'));
  check(
    'an authorisation arriving after capture is refused as out of order',
    late.status === 200 && late.body['applied'] === false && late.body['reason'] === 'out_of_order',
    late.body,
  );

  const afterLate = await paymentRow(intent.paymentId);
  check('a late webhook cannot un-capture money', afterLate.status === 'paid', afterLate.status);

  const recorded = await prisma.paymentWebhookEvent.findFirst({
    where: { providerEventId: eventId('late') },
  });
  check(
    'the refusal is recorded with its reason',
    recorded !== null &&
      recorded.processedAt !== null &&
      (recorded.processingError ?? '').includes('out_of_order'),
    recorded?.processingError,
  );

  const payTwice = await startPayment(cardOrder.id);
  check(
    'a settled order cannot be paid a second time',
    payTwice.status === 409 && payTwice.body['code'] === 'PAYMENT_ALREADY_SETTLED',
    payTwice.body,
  );

  /* ------------------------------ a declined card ----------------------------- */
  console.log('\na declined card leaves the door open');

  const retryOrder = await placeOrder('card');
  const firstTry = (await startPayment(retryOrder.id)).body as unknown as IntentBody;
  const firstProviderId = (await paymentRow(firstTry.paymentId)).providerPaymentId ?? '';

  const declined = await postWebhook(paymentEvent(eventId('failed'), firstProviderId, 'failed'));
  check(
    'a failure is applied like any other outcome',
    declined.status === 200 && declined.body['applied'] === true,
    declined.body,
  );

  const failedRow = await paymentRow(firstTry.paymentId);
  check('the attempt is failed', failedRow.status === 'failed', failedRow.status);
  check('the failure is dated', failedRow.failedAt !== null, failedRow.failedAt);
  check('the reason is kept', failedRow.failureCode === 'failed', failedRow.failureCode);

  const stillPayable = await orderRow(retryOrder.id);
  check(
    'the order stays payable, because the customer may try another card',
    stillPayable.paymentStatus === 'pending',
    stillPayable.paymentStatus,
  );

  const secondTry = await startPayment(retryOrder.id);
  check('a second attempt is allowed', secondTry.status === 201, secondTry.body);

  const revive = await postWebhook(paymentEvent(eventId('revive'), firstProviderId, 'paid'));
  check(
    'a dead attempt cannot be brought back to life',
    revive.status === 200 &&
      revive.body['applied'] === false &&
      revive.body['reason'] === 'out_of_order',
    revive.body,
  );

  const secondProviderId =
    (await paymentRow((secondTry.body as unknown as IntentBody).paymentId)).providerPaymentId ?? '';
  check(
    'the two attempts are separate charges at the provider',
    secondProviderId !== firstProviderId,
    { first: firstProviderId, second: secondProviderId },
  );

  /* --------------------------------- refunds --------------------------------- */
  console.log('\nrefunds');

  const refundPath = `/orders/manage/${cardOrder.id}/refunds`;
  const total = cardOrder.totals.total;
  const half = Math.floor(total / 2);

  const customerRefund = await call(refundPath, {
    method: 'POST',
    token: customerToken,
    body: { amount: half, reason: 'I would like my money back' },
  });
  check('a customer cannot refund themselves', customerRefund.status === 403, customerRefund.body);

  const employeeRefund = await call(refundPath, {
    method: 'POST',
    token: employeeToken,
    body: { amount: half, reason: 'Customer asked at the counter' },
  });
  check('an employee cannot give money back', employeeRefund.status === 403, employeeRefund.body);

  const zero = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: 0, reason: 'Nothing at all' },
  });
  check('a refund of nothing is not a refund', zero.status === 422, zero.body);

  const wordless = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: half, reason: 'x' },
  });
  check('a refund must say why', wordless.status === 422, wordless.body);

  const unpaid = await call(`/orders/manage/${retryOrder.id}/refunds`, {
    method: 'POST',
    token: adminToken,
    body: { amount: 100, reason: 'Nothing was ever collected here' },
  });
  check(
    'an order that was never paid has nothing to give back',
    unpaid.status === 409 && unpaid.body['code'] === 'REFUND_NOT_ALLOWED',
    unpaid.body,
  );

  const tooMuch = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: total + 1, reason: 'More than was ever collected' },
  });
  check(
    'nobody can be refunded more than they paid',
    tooMuch.status === 409 && tooMuch.body['code'] === 'REFUND_EXCEEDS_PAID_AMOUNT',
    tooMuch.body,
  );

  const partial = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: half, reason: 'Two items were missing from the bag' },
  });
  check('a partial refund is accepted', partial.status === 201, partial.body);

  const partialBody = partial.body as unknown as RefundBody;
  check('the refund is for what was asked', partialBody.amount === half, partialBody.amount);
  check('the provider confirmed it', partialBody.status === 'refunded', partialBody.status);
  check('the provider named it', partialBody.providerRefundId !== null, partialBody);
  check('the moment is recorded', partialBody.processedAt !== null, partialBody.processedAt);

  const partlyBack = await paymentRow(intent.paymentId);
  check(
    'the payment is partially refunded',
    partlyBack.status === 'partially_refunded',
    partlyBack.status,
  );
  const partlyBackOrder = await orderRow(cardOrder.id);
  check(
    'the order says so too',
    partlyBackOrder.paymentStatus === 'partially_refunded',
    partlyBackOrder.paymentStatus,
  );

  const overRemainder = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: total - half + 1, reason: 'One halala more than remains' },
  });
  check(
    'the first refund is counted against the second',
    overRemainder.status === 409 && overRemainder.body['code'] === 'REFUND_EXCEEDS_PAID_AMOUNT',
    overRemainder.body,
  );

  const remainder = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: total - half, reason: 'The rest of the order was wrong as well' },
  });
  check('the remainder can be refunded', remainder.status === 201, remainder.body);

  const fullyBack = await paymentRow(intent.paymentId);
  check('the payment is fully refunded', fullyBack.status === 'refunded', fullyBack.status);
  const fullyBackOrder = await orderRow(cardOrder.id);
  check(
    'the order is fully refunded',
    fullyBackOrder.paymentStatus === 'refunded',
    fullyBackOrder.paymentStatus,
  );

  const exhausted = await call(refundPath, {
    method: 'POST',
    token: adminToken,
    body: { amount: 100, reason: 'There is nothing left to give' },
  });
  check(
    'a fully refunded payment has nothing left to give',
    exhausted.status === 409 && exhausted.body['code'] === 'REFUND_NOT_ALLOWED',
    exhausted.body,
  );

  const ledger = await prisma.refund.aggregate({
    where: { paymentId: intent.paymentId, status: { not: 'failed' } },
    _sum: { amount: true },
  });
  check('the refunds sum to exactly what was collected, never more', ledger._sum.amount === total, {
    refunded: ledger._sum.amount,
    paid: total,
  });

  const history = await call(refundPath, { token: adminToken });
  const rows = history.body['items'] as RefundBody[];
  check(
    'both refunds are on the record',
    history.status === 200 && rows.length === 2,
    history.body,
  );
  check(
    'the newest refund is listed first',
    rows[0]?.amount === total - half,
    rows.map((row) => row.amount),
  );

  const whoAsked = await prisma.refund.findFirst({
    where: { paymentId: intent.paymentId },
    orderBy: { createdAt: 'desc' },
    select: { requestedById: true },
  });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
  check(
    'the refund is recorded against the admin who asked for it',
    whoAsked?.requestedById === admin.id,
    whoAsked,
  );

  const customerHistory = await call(refundPath, { token: customerToken });
  check(
    'a customer cannot read the refund ledger',
    customerHistory.status === 403,
    customerHistory.body,
  );

  /* -------------------------------- cleanup --------------------------------- */

  const orderIds = [cashOrder.id, cardOrder.id, dictatedOrder.id, retryOrder.id];
  await prisma.paymentWebhookEvent.deleteMany({
    where: { providerEventId: { startsWith: `evt_${runId}_` } },
  });
  await deleteOrders(orderIds);

  await prisma.idempotencyKey.deleteMany({ where: { userId: customer.id } });
  await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
  await prisma.address.delete({ where: { id: address.id } });
  await purgeOnlookers();

  await restore();

  console.log(`\n${String(passed)} passed, ${String(failed)} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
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
  await prisma.refund.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.paymentWebhookEvent.deleteMany({
    where: { payment: { orderId: { in: orderIds } } },
  });
  await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.inventoryMovement.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderStatusEvent.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.delivery.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
}

/** Sweeps up the synthetic second customer, including one left by a dead run. */
async function purgeOnlookers(): Promise<void> {
  const stale = await prisma.user.findMany({
    where: { fullName: ONLOOKER_NAME },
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
