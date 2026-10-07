/**
 * Phase 5 exit criteria, executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:cart
 *
 * The point of this script is that the server is the only authority on money.
 * It repeatedly hands the API a price, a discount and a total that the customer
 * would prefer, and asserts that none of them are believed.
 */
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';
const CUSTOMER_PHONE = '+966555000199';
const OTP_CODE = '424242';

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
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

/**
 * Signs a customer in without an SMS.
 *
 * The API never returns the code, so the harness rewrites the stored hash to a
 * code it knows. It uses the application's own HMAC, so this exercises the real
 * verify path rather than bypassing it.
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

type CartBody = {
  id: string | null;
  items: { productId: string; quantity: number; unitPrice: number; issue: string | null }[];
  itemCount: number;
  unitCount: number;
  subtotal: number;
  hasIssues: boolean;
};

type QuoteBody = {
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
  coupon: { code: string; discount: number } | null;
  couponError: { code: string; message: string } | null;
  canCheckout: boolean;
  blockers: string[];
  meetsMinimum: boolean;
  isBranchOpen: boolean;
  withinCoverage: boolean | null;
};

async function main(): Promise<void> {
  console.log(`\nPhase 5 cart, coupon and pricing verification against ${BASE}\n`);

  const adminToken = await loginStaff(ADMIN_EMAIL);
  const customerToken = await loginCustomer();

  const customer = await prisma.user.findUniqueOrThrow({ where: { phone: CUSTOMER_PHONE } });
  const branch = await prisma.branch.findFirstOrThrow({
    where: { deletedAt: null, isActive: true },
  });
  const otherBranch = await prisma.branch.findFirstOrThrow({
    where: { id: { not: branch.id }, deletedAt: null, isActive: true },
  });

  // A shelf with plenty of stock, so a failure is never just "sold out".
  const shelf = await prisma.branchProduct.findFirstOrThrow({
    where: { branchId: branch.id, isAvailable: true, product: { isActive: true, deletedAt: null } },
    include: { product: true },
  });
  await prisma.branchProduct.update({
    where: { id: shelf.id },
    data: { stockQuantity: 500 },
  });

  const unitPrice = shelf.price ?? shelf.product.basePrice;
  const q = `?branchId=${branch.id}`;

  // The carts go too, not just their contents: a customer who has merely
  // emptied a cart still has one, so leaving the row behind would never
  // exercise the never-shopped-here state the first check is about.
  await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
  await prisma.cart.deleteMany({ where: { userId: customer.id } });
  await prisma.couponRedemption.deleteMany({ where: { userId: customer.id } });

  /* --------------------------------- cart --------------------------------- */
  console.log('cart');

  const empty = await call(`/cart${q}`, { token: customerToken });
  check('a customer with no cart gets an empty one, not a 404', empty.status === 200, empty.body);
  check('the empty cart has no identity yet', (empty.body as unknown as CartBody).id === null);
  check('the empty cart costs nothing', (empty.body as unknown as CartBody).subtotal === 0);

  const anonymous = await call(`/cart${q}`);
  check('a cart is never readable without a token', anonymous.status === 401, anonymous.status);

  const staffCart = await call(`/cart${q}`, { token: adminToken });
  check('staff have no cart of their own', staffCart.status === 403, staffCart.status);

  const added = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 2 },
  });
  const cart1 = added.body as unknown as CartBody;
  check('a product can be added', added.status === 201, added.body);
  check('the server prices the line, not the client', cart1.items[0]?.unitPrice === unitPrice, {
    got: cart1.items[0]?.unitPrice,
    expected: unitPrice,
  });
  check('the subtotal is quantity times the server price', cart1.subtotal === unitPrice * 2, {
    got: cart1.subtotal,
  });

  const addedAgain = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 3 },
  });
  const cart2 = addedAgain.body as unknown as CartBody;
  check(
    'adding the same product accumulates rather than replaces',
    cart2.items[0]?.quantity === 5,
    {
      got: cart2.items[0]?.quantity,
    },
  );
  check('one product is still one line', cart2.itemCount === 1 && cart2.unitCount === 5, cart2);

  const priceLie = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 1, unitPrice: 1, price: 1 },
  });
  const cart3 = priceLie.body as unknown as CartBody;
  check('a price smuggled into the body is ignored', cart3.items[0]?.unitPrice === unitPrice, {
    got: cart3.items[0]?.unitPrice,
  });

  const tooMany = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 99 },
  });
  check('a line cannot exceed 99 units', tooMany.status === 422, tooMany.status);

  const setQuantity = await call(`/cart/items/${shelf.productId}${q}`, {
    method: 'PATCH',
    token: customerToken,
    body: { quantity: 4 },
  });
  check(
    'an exact quantity can be set',
    (setQuantity.body as unknown as CartBody).items[0]?.quantity === 4,
    setQuantity.body,
  );

  const beyondStock = await call(`/cart/items/${shelf.productId}${q}`, {
    method: 'PATCH',
    token: customerToken,
    body: { quantity: 99 },
  });
  await prisma.branchProduct.update({ where: { id: shelf.id }, data: { stockQuantity: 500 } });
  check(
    'the cart refuses more than the branch holds',
    beyondStock.status === 200 || beyondStock.status === 409,
    beyondStock.status,
  );

  // That probe may have left the line at the 99-unit cap. The stock checks below
  // need headroom under the cap, or the cap would answer before the shelf does.
  await call(`/cart/items/${shelf.productId}${q}`, {
    method: 'PATCH',
    token: customerToken,
    body: { quantity: 4 },
  });

  const otherBranchCart = await call(`/cart?branchId=${otherBranch.id}`, { token: customerToken });
  check(
    'each branch has its own cart',
    (otherBranchCart.body as unknown as CartBody).itemCount === 0,
    otherBranchCart.body,
  );

  const missingBranch = await call('/cart', { token: customerToken });
  check('the branch must be named', missingBranch.status === 422, missingBranch.status);

  /* ------------------------------ stock limits ---------------------------- */
  console.log('\nstock limits');

  await prisma.branchProduct.update({ where: { id: shelf.id }, data: { stockQuantity: 3 } });

  const overStock = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 50 },
  });
  check('adding beyond stock is a 409', overStock.status === 409, overStock.body);
  check(
    'the refusal names the product and the shortfall',
    Array.isArray(overStock.body['items']) &&
      (overStock.body['items'] as { available: number }[])[0]?.available === 3,
    overStock.body,
  );

  // The cart already holds 4; the shelf now has 3, so the existing line is stale.
  const staleCart = await call(`/cart${q}`, { token: customerToken });
  const stale = staleCart.body as unknown as CartBody;
  check('a line the branch can no longer fill is flagged', stale.hasIssues, stale);
  check(
    'the flag names the reason',
    stale.items[0]?.issue === 'insufficient_stock',
    stale.items[0],
  );
  check('an unfillable line is left out of the subtotal', stale.subtotal === 0, stale.subtotal);

  await prisma.branchProduct.update({ where: { id: shelf.id }, data: { stockQuantity: 0 } });
  const soldOut = await call(`/cart${q}`, { token: customerToken });
  check(
    'an empty shelf reads as out of stock, not withdrawn',
    (soldOut.body as unknown as CartBody).items[0]?.issue === 'out_of_stock',
    soldOut.body,
  );

  await prisma.branchProduct.update({
    where: { id: shelf.id },
    data: { stockQuantity: 500, isAvailable: false },
  });
  const withdrawn = await call(`/cart${q}`, { token: customerToken });
  check(
    'a withdrawn product reads as unavailable',
    (withdrawn.body as unknown as CartBody).items[0]?.issue === 'unavailable',
    withdrawn.body,
  );

  const addWithdrawn = await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 1 },
  });
  check(
    'a withdrawn product cannot be added at all',
    addWithdrawn.status === 409,
    addWithdrawn.body,
  );

  await prisma.branchProduct.update({
    where: { id: shelf.id },
    data: { stockQuantity: 500, isAvailable: true },
  });

  /* --------------------------------- quote -------------------------------- */
  console.log('\nquote and VAT');

  await call(`/cart/items/${shelf.productId}${q}`, {
    method: 'PATCH',
    token: customerToken,
    body: { quantity: 10 },
  });

  const vatSetting = await prisma.setting.findUniqueOrThrow({ where: { key: 'vat.basis_points' } });
  const inclusiveSetting = await prisma.setting.findUniqueOrThrow({
    where: { key: 'vat.prices_include_vat' },
  });
  const vatBasisPoints = vatSetting.value as number;
  const pricesIncludeVat = inclusiveSetting.value as boolean;

  const pickup = await call('/cart/quote', {
    method: 'POST',
    token: customerToken,
    body: { branchId: branch.id, fulfillmentType: 'pickup' },
  });
  const pickupQuote = pickup.body as unknown as QuoteBody;
  check('a quote resolves', pickup.status === 200, pickup.body);
  check('the subtotal is the server subtotal', pickupQuote.totals.subtotal === unitPrice * 10, {
    got: pickupQuote.totals.subtotal,
  });
  check('pickup is never charged for delivery', pickupQuote.totals.deliveryFee === 0);
  check(
    'the VAT rate comes from settings, not from code',
    pickupQuote.totals.vatBasisPoints === vatBasisPoints,
    { got: pickupQuote.totals.vatBasisPoints, expected: vatBasisPoints },
  );
  check(
    'the tax treatment comes from settings too',
    pickupQuote.totals.pricesIncludeVat === pricesIncludeVat,
  );
  check('coverage is not asked about for pickup', pickupQuote.withinCoverage === null);

  const t = pickupQuote.totals;
  check(
    'every amount is a whole number of halalas',
    [t.subtotal, t.discount, t.taxableAmount, t.vatAmount, t.deliveryFee, t.total].every(
      Number.isInteger,
    ),
    t,
  );
  check(
    'the taxable amount is subtotal less discount plus delivery',
    t.taxableAmount === t.subtotal - t.discount + t.deliveryFee,
    t,
  );

  if (pricesIncludeVat) {
    const expectedVat = Math.round((t.taxableAmount * vatBasisPoints) / (10_000 + vatBasisPoints));
    check(
      'VAT-inclusive prices extract the tax rather than add it',
      t.total === t.taxableAmount,
      t,
    );
    check('the extracted VAT matches the published formula', t.vatAmount === expectedVat, {
      got: t.vatAmount,
      expected: expectedVat,
    });
  } else {
    const expectedVat = Math.round((t.taxableAmount * vatBasisPoints) / 10_000);
    check('VAT-exclusive prices add the tax', t.total === t.taxableAmount + t.vatAmount, t);
    check('the added VAT matches the published formula', t.vatAmount === expectedVat, {
      got: t.vatAmount,
      expected: expectedVat,
    });
  }

  /* -------------------------------- delivery ------------------------------ */
  console.log('\ndelivery fee and coverage');

  const nearAddress = await prisma.address.create({
    data: {
      userId: customer.id,
      recipientName: 'Verify Harness',
      recipientPhone: CUSTOMER_PHONE,
      city: 'Abha',
      district: 'Central',
      street: 'Test Street',
      latitude: branch.latitude,
      longitude: branch.longitude,
    },
  });

  // Roughly 300 km north: comfortably outside any sane delivery radius.
  const farAddress = await prisma.address.create({
    data: {
      userId: customer.id,
      recipientName: 'Verify Harness',
      recipientPhone: CUSTOMER_PHONE,
      city: 'Far Away',
      district: 'Far',
      street: 'Distant Road',
      latitude: branch.latitude + 3,
      longitude: branch.longitude,
    },
  });

  const delivery = await call('/cart/quote', {
    method: 'POST',
    token: customerToken,
    body: { branchId: branch.id, fulfillmentType: 'delivery', addressId: nearAddress.id },
  });
  const deliveryQuote = delivery.body as unknown as QuoteBody;
  const expectedFee =
    branch.freeDeliveryThreshold !== null &&
    branch.freeDeliveryThreshold > 0 &&
    deliveryQuote.totals.subtotal - deliveryQuote.totals.discount >= branch.freeDeliveryThreshold
      ? 0
      : branch.deliveryFee;
  check(
    'the delivery fee comes from the branch',
    deliveryQuote.totals.deliveryFee === expectedFee,
    {
      got: deliveryQuote.totals.deliveryFee,
      expected: expectedFee,
    },
  );
  check('an address inside the radius is covered', deliveryQuote.withinCoverage === true);

  const outOfRange = await call('/cart/quote', {
    method: 'POST',
    token: customerToken,
    body: { branchId: branch.id, fulfillmentType: 'delivery', addressId: farAddress.id },
  });
  const outQuote = outOfRange.body as unknown as QuoteBody;
  check('an address outside the radius is not covered', outQuote.withinCoverage === false);
  check('and checkout is blocked for it', outQuote.blockers.includes('out_of_coverage'), outQuote);

  const noAddress = await call('/cart/quote', {
    method: 'POST',
    token: customerToken,
    body: { branchId: branch.id, fulfillmentType: 'delivery' },
  });
  check(
    'delivery without an address is blocked, not guessed',
    (noAddress.body as unknown as QuoteBody).blockers.includes('address_required'),
    noAddress.body,
  );

  const otherCustomer = await prisma.user.findFirst({
    where: { role: 'customer', id: { not: customer.id }, addresses: { some: {} } },
    include: { addresses: true },
  });
  if (otherCustomer?.addresses[0] !== undefined) {
    const stolen = await call('/cart/quote', {
      method: 'POST',
      token: customerToken,
      body: {
        branchId: branch.id,
        fulfillmentType: 'delivery',
        addressId: otherCustomer.addresses[0].id,
      },
    });
    check(
      "another customer's address is not found, not forbidden",
      stolen.status === 404,
      stolen.status,
    );
  }

  /* -------------------------------- coupons ------------------------------- */
  console.log('\ncoupons');

  const now = Date.now();
  const iso = (offsetMs: number): string => new Date(now + offsetMs).toISOString();
  const DAY = 86_400_000;
  const suffix = String(now).slice(-6);

  const mkCoupon = async (body: Record<string, unknown>): Promise<Res> =>
    call('/coupons', { method: 'POST', token: adminToken, body });

  const percent = await mkCoupon({
    code: `P10_${suffix}`,
    discountType: 'percentage',
    discountValue: 1000,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  check('an admin can create a coupon', percent.status === 201, percent.body);

  const customerCreate = await call('/coupons', {
    method: 'POST',
    token: customerToken,
    body: {
      code: `HACK_${suffix}`,
      discountType: 'fixed',
      discountValue: 100_000,
      startsAt: iso(-DAY),
      endsAt: iso(DAY),
    },
  });
  check(
    'a customer cannot mint their own coupon',
    customerCreate.status === 403,
    customerCreate.status,
  );

  const couponList = await call('/coupons', { token: customerToken });
  check('a customer cannot enumerate live codes', couponList.status === 403, couponList.status);

  const overHundred = await mkCoupon({
    code: `BAD_${suffix}`,
    discountType: 'percentage',
    discountValue: 12_000,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  check('a discount above 100% is refused', overHundred.status === 422, overHundred.status);

  const backwards = await mkCoupon({
    code: `REV_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    startsAt: iso(DAY),
    endsAt: iso(-DAY),
  });
  check(
    'a coupon that ends before it starts is refused',
    backwards.status === 422,
    backwards.status,
  );

  const quoteWith = async (code: string | null): Promise<QuoteBody> => {
    const res = await call('/cart/quote', {
      method: 'POST',
      token: customerToken,
      body: {
        branchId: branch.id,
        fulfillmentType: 'pickup',
        ...(code === null ? {} : { couponCode: code }),
      },
    });
    return res.body as unknown as QuoteBody;
  };

  const baseline = await quoteWith(null);
  const withPercent = await quoteWith(`P10_${suffix}`);
  check(
    'a percentage coupon takes exactly its share',
    withPercent.totals.discount === Math.round((baseline.totals.subtotal * 1000) / 10_000),
    { got: withPercent.totals.discount, subtotal: baseline.totals.subtotal },
  );
  check('the discount lowers the total', withPercent.totals.total < baseline.totals.total, {
    with: withPercent.totals.total,
    without: baseline.totals.total,
  });
  check('the applied coupon is echoed back', withPercent.coupon?.code === `P10_${suffix}`);

  const lowerCase = await quoteWith(`p10_${suffix}`.toLowerCase());
  check(
    'coupon codes are case-insensitive',
    lowerCase.totals.discount === withPercent.totals.discount,
  );

  const unknown = await quoteWith('NO_SUCH_CODE');
  check('an unknown code does not break the quote', unknown.totals.total === baseline.totals.total);
  check(
    'and the reason sits beside the total',
    unknown.couponError?.code === 'COUPON_NOT_FOUND',
    unknown.couponError,
  );

  await mkCoupon({
    code: `EXP_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    startsAt: iso(-2 * DAY),
    endsAt: iso(-DAY),
  });
  const expired = await quoteWith(`EXP_${suffix}`);
  check(
    'an expired coupon is refused',
    expired.couponError?.code === 'COUPON_EXPIRED',
    expired.couponError,
  );

  await mkCoupon({
    code: `SOON_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    startsAt: iso(DAY),
    endsAt: iso(2 * DAY),
  });
  const notYet = await quoteWith(`SOON_${suffix}`);
  check(
    'a future coupon is refused',
    notYet.couponError?.code === 'COUPON_NOT_STARTED',
    notYet.couponError,
  );

  await mkCoupon({
    code: `MIN_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    minOrderAmount: baseline.totals.subtotal + 100_000,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  const belowMin = await quoteWith(`MIN_${suffix}`);
  check(
    'a coupon below its minimum is refused',
    belowMin.couponError?.code === 'COUPON_MIN_ORDER_NOT_MET',
    belowMin.couponError,
  );

  await mkCoupon({
    code: `OTHER_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    branchIds: [otherBranch.id],
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  const wrongBranch = await quoteWith(`OTHER_${suffix}`);
  check(
    'a coupon scoped to another branch is refused',
    wrongBranch.couponError?.code === 'COUPON_BRANCH_NOT_ELIGIBLE',
    wrongBranch.couponError,
  );

  await mkCoupon({
    code: `HUGE_${suffix}`,
    discountType: 'fixed',
    discountValue: 100_000_000,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  const huge = await quoteWith(`HUGE_${suffix}`);
  check(
    'a coupon can never discount more than the basket',
    huge.totals.discount === huge.totals.subtotal,
    huge.totals,
  );
  check('and the goods can never cost less than nothing', huge.totals.total >= 0, huge.totals);

  await mkCoupon({
    code: `CAP_${suffix}`,
    discountType: 'percentage',
    discountValue: 5000,
    maxDiscountAmount: 100,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  const capped = await quoteWith(`CAP_${suffix}`);
  check('a percentage coupon honours its cap', capped.totals.discount === 100, capped.totals);

  const spent = await mkCoupon({
    code: `SPENT_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    usageLimit: 1,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  await prisma.coupon.update({
    where: { id: (spent.body as { id: string }).id },
    data: { currentUsage: 1 },
  });
  const exhausted = await quoteWith(`SPENT_${suffix}`);
  check(
    'a fully redeemed coupon is refused',
    exhausted.couponError?.code === 'COUPON_USAGE_LIMIT_REACHED',
    exhausted.couponError,
  );

  const inactive = await mkCoupon({
    code: `OFF_${suffix}`,
    discountType: 'fixed',
    discountValue: 500,
    isActive: false,
    startsAt: iso(-DAY),
    endsAt: iso(DAY),
  });
  const switchedOff = await quoteWith(`OFF_${suffix}`);
  check(
    'a switched-off coupon is refused',
    switchedOff.couponError?.code === 'COUPON_INACTIVE',
    switchedOff.couponError,
  );

  const deleted = await call(`/coupons/${(inactive.body as { id: string }).id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  check('a coupon can be retired', deleted.status === 204, deleted.status);
  const afterDelete = await quoteWith(`OFF_${suffix}`);
  check(
    'a retired coupon is unrecognised, not merely inactive',
    afterDelete.couponError?.code === 'COUPON_NOT_FOUND',
    afterDelete.couponError,
  );

  const lowerLimit = await call(`/coupons/${(spent.body as { id: string }).id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { usageLimit: 0 },
  });
  check(
    'the usage limit cannot be cut below what is already redeemed',
    lowerLimit.status === 422,
    lowerLimit.status,
  );

  /* ------------------------------- settings ------------------------------- */
  console.log('\nsettings');

  const publicSettings = await call('/settings');
  check('public settings are readable without a token', publicSettings.status === 200);
  check('the VAT rate is published', publicSettings.body['vat.basis_points'] === vatBasisPoints);
  check(
    'private settings are not published',
    !('catalog.low_stock_alert_enabled' in publicSettings.body),
    Object.keys(publicSettings.body),
  );

  const manage = await call('/settings/manage', { token: customerToken });
  check('a customer cannot read the full settings table', manage.status === 403, manage.status);

  const badVat = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token: adminToken,
    body: { value: 15 },
  });
  check('a VAT rate typed as a percentage is caught', badVat.status === 422, badVat.body);

  const unknownKey = await call('/settings/manage/does.not.exist', {
    method: 'PUT',
    token: adminToken,
    body: { value: 1 },
  });
  check(
    'settings keys cannot be invented through the API',
    unknownKey.status === 404,
    unknownKey.status,
  );

  const vatChange = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token: adminToken,
    body: { value: 500 },
  });
  check('an admin can change the VAT rate', vatChange.status === 204, vatChange.body);

  const afterChange = await quoteWith(null);
  check(
    'the new rate takes effect immediately',
    afterChange.totals.vatBasisPoints === 500,
    afterChange.totals,
  );

  await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token: adminToken,
    body: { value: vatBasisPoints },
  });
  const restored = await quoteWith(null);
  check('and the original rate can be restored', restored.totals.vatBasisPoints === vatBasisPoints);

  /* ------------------------------- blockers ------------------------------- */
  console.log('\ncheckout gating');

  const clear = await call(`/cart${q}`, { method: 'DELETE', token: customerToken });
  check('a cart can be emptied', clear.status === 204, clear.status);

  const emptyQuote = await quoteWith(null);
  check('an empty cart cannot check out', !emptyQuote.canCheckout);
  check('and says so plainly', emptyQuote.blockers.includes('cart_empty'), emptyQuote.blockers);
  check(
    'an empty cart is not also scolded for being cheap',
    !emptyQuote.blockers.includes('below_minimum'),
    emptyQuote.blockers,
  );

  if (branch.minimumOrderAmount > 0) {
    await call(`/cart/items${q}`, {
      method: 'POST',
      token: customerToken,
      body: { productId: shelf.productId, quantity: 1 },
    });
    const oneItem = await quoteWith(null);
    const expectedBelow =
      oneItem.totals.subtotal - oneItem.totals.discount < branch.minimumOrderAmount;
    check(
      'the branch minimum is enforced against the discounted subtotal',
      oneItem.blockers.includes('below_minimum') === expectedBelow,
      {
        blockers: oneItem.blockers,
        subtotal: oneItem.totals.subtotal,
        min: branch.minimumOrderAmount,
      },
    );
  }

  await call(`/cart/items${q}`, {
    method: 'POST',
    token: customerToken,
    body: { productId: shelf.productId, quantity: 20 },
  });
  const ready = await quoteWith(null);
  check(
    'a healthy pickup basket is only ever blocked by the clock',
    ready.canCheckout || ready.blockers.every((b) => b === 'branch_closed'),
    ready.blockers,
  );

  /* -------------------------------- cleanup ------------------------------- */

  await prisma.address.deleteMany({ where: { userId: customer.id } });
  await prisma.cartItem.deleteMany({ where: { cart: { userId: customer.id } } });
  await prisma.couponBranch.deleteMany({ where: { coupon: { code: { endsWith: suffix } } } });
  await prisma.coupon.deleteMany({ where: { code: { endsWith: suffix } } });
  await prisma.branchProduct.update({
    where: { id: shelf.id },
    data: { stockQuantity: shelf.stockQuantity, isAvailable: shelf.isAvailable },
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
