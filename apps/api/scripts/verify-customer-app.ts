/**
 * The Flutter customer app's half of the contract, executed against the real API.
 *
 * The Dart unit suite proves the app parses the shapes it *expects*. It cannot
 * prove the server still sends them: `FakeApi` never touches the network, so a
 * field renamed in a controller would leave 144 green tests and an app that
 * throws `ApiException.malformed` on launch. This harness closes that gap by
 * issuing exactly the requests `apps/customer/lib/data/*_repository.dart` issue -
 * same paths, same query keys, same bodies, same `x-client: mobile` header - and
 * asserting each reply against the same required/optional field contract the
 * Dart models enforce when they read it.
 *
 * `shape()` below is a transcription of `JsonReader`: a key with no `?` is what
 * `str`/`integer`/`obj` demand and throw without, a key with `?` is what the
 * `OrNull` readers tolerate. When this file and a model disagree, one of them is
 * wrong, which is the entire point.
 *
 * Run with the API up:  pnpm --filter @jack/api verify:customer-app
 */
import { createHmac, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const CUSTOMER_PHONE = '+966555000411';
const OTP_CODE = '424242';

/** Abha, near the seeded branches - `/branches/nearest` needs a real point. */
const NEAR = { latitude: 18.2465, longitude: 42.5117 };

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

type Json = Record<string, unknown>;
type Res = { status: number; body: Json; raw: unknown };

async function call(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    token?: string;
    idempotencyKey?: string;
    /** The app always sends this. One test deliberately omits it. */
    mobile?: boolean;
  } = {},
): Promise<Res> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.mobile !== false) headers['x-client'] = 'mobile';
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  if (init.idempotencyKey !== undefined) headers['idempotency-key'] = init.idempotencyKey;

  const response = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  const raw: unknown = text.length > 0 ? JSON.parse(text) : null;

  return {
    status: response.status,
    body: Array.isArray(raw) ? { items: raw } : ((raw ?? {}) as Json),
    raw,
  };
}

/* ---------------------------------------------------------------- shapes -- */

type Kind = 'string' | 'int' | 'number' | 'bool' | 'object' | 'array' | 'iso';
/** A trailing `?` marks a field the Dart side reads with an `OrNull` reader. */
type Spec = Record<string, Kind | `${Kind}?`>;

function isKind(value: unknown, kind: Kind): boolean {
  switch (kind) {
    case 'string':
      return typeof value === 'string';
    // `JsonReader.integer` accepts a whole number sent as a double, and JSON
    // gives us no way to tell `1999` from `1999.0` anyway.
    case 'int':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'bool':
      return typeof value === 'boolean';
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'iso':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value));
  }
}

/** Every violation, so one run names every field rather than the first. */
function violations(json: unknown, spec: Spec): string[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return ['the body is not a JSON object'];
  }
  const record = json as Json;
  const found: string[] = [];

  for (const [key, declared] of Object.entries(spec)) {
    const optional = declared.endsWith('?');
    const kind = (optional ? declared.slice(0, -1) : declared) as Kind;
    const value = record[key];

    if (value === undefined || value === null) {
      if (!optional) found.push(`${key} is ${value === undefined ? 'missing' : 'null'}`);
      continue;
    }
    if (!isKind(value, kind)) found.push(`${key} is ${typeof value}, expected ${kind}`);
  }
  return found;
}

function shape(label: string, json: unknown, spec: Spec): void {
  const found = violations(json, spec);
  check(label, found.length === 0, found);
}

/** The same contract applied to every element, reported once. */
function shapeEach(label: string, list: unknown, spec: Spec): void {
  if (!Array.isArray(list)) {
    check(label, false, 'not an array');
    return;
  }
  const found = list.flatMap((element, index) =>
    violations(element, spec).map((problem) => `[${String(index)}] ${problem}`),
  );
  check(`${label} (${String(list.length)})`, list.length > 0 && found.length === 0, found);
}

/* ------------------------------------------------- the models, as specs --- */

const LOCALIZED: Spec = { ar: 'string', en: 'string?' };

const BRANCH: Spec = {
  id: 'string',
  code: 'string',
  name: 'object',
  address: 'object',
  city: 'object',
  phone: 'string',
  coordinates: 'object',
  deliveryFee: 'int',
  freeDeliveryThreshold: 'int?',
  minimumOrderAmount: 'int',
  preparationMinutes: 'int?',
  deliveryRadiusMeters: 'int?',
  isActive: 'bool?',
};

const CATEGORY: Spec = {
  id: 'string',
  slug: 'string',
  name: 'object',
  imageUrl: 'string?',
  iconName: 'string?',
  parentId: 'string?',
  sortOrder: 'int?',
  isActive: 'bool?',
  children: 'array?',
};

const PRODUCT: Spec = {
  id: 'string',
  sku: 'string',
  slug: 'string',
  name: 'object',
  categoryId: 'string',
  images: 'array?',
  unit: 'string',
  stepQuantity: 'number?',
  price: 'int',
  compareAtPrice: 'int?',
  isPurchasable: 'bool',
  inStock: 'bool',
};

const CART_LINE: Spec = {
  id: 'string',
  productId: 'string',
  name: 'object',
  sku: 'string',
  imageUrl: 'string?',
  unit: 'string',
  stepQuantity: 'number?',
  quantity: 'int',
  unitPrice: 'int',
  lineTotal: 'int',
  availableQuantity: 'int?',
  issue: 'string?',
};

const CART: Spec = {
  id: 'string?',
  branchId: 'string',
  items: 'array',
  itemCount: 'int?',
  unitCount: 'int?',
  subtotal: 'int?',
  hasIssues: 'bool',
};

const TOTALS: Spec = {
  subtotal: 'int',
  discount: 'int',
  taxableAmount: 'int',
  vatAmount: 'int',
  deliveryFee: 'int',
  total: 'int',
  vatBasisPoints: 'int?',
  pricesIncludeVat: 'bool?',
};

const QUOTE: Spec = {
  branchId: 'string',
  fulfillmentType: 'string',
  items: 'array',
  totals: 'object',
  coupon: 'object?',
  couponError: 'object?',
  minimumOrderAmount: 'int?',
  meetsMinimum: 'bool?',
  isBranchOpen: 'bool?',
  canCheckout: 'bool',
  blockers: 'array?',
};

const ADDRESS: Spec = {
  id: 'string',
  label: 'string',
  recipientName: 'string',
  recipientPhone: 'string',
  city: 'string',
  district: 'string',
  street: 'string',
  buildingNo: 'string?',
  apartmentNo: 'string?',
  additionalNumber: 'string?',
  postalCode: 'string?',
  notes: 'string?',
  latitude: 'number',
  longitude: 'number',
  isDefault: 'bool',
  createdAt: 'iso',
};

const ORDER_ITEM: Spec = {
  id: 'string',
  productId: 'string',
  productNameAr: 'string',
  productNameEn: 'string?',
  productImageUrl: 'string?',
  sku: 'string',
  unitPrice: 'int',
  quantity: 'int',
  lineTotal: 'int',
};

const ORDER: Spec = {
  id: 'string',
  orderNumber: 'string',
  status: 'string',
  paymentStatus: 'string',
  paymentMethod: 'string',
  fulfillmentType: 'string',
  branchId: 'string',
  customerId: 'string',
  items: 'array',
  totals: 'object',
  couponCode: 'string?',
  notes: 'string?',
  deliveryAddress: 'object?',
  placedAt: 'iso',
  estimatedReadyAt: 'iso?',
  deliveredAt: 'iso?',
  cancelledAt: 'iso?',
  cancellationReason: 'string?',
};

const ADDRESS_SNAPSHOT: Spec = {
  recipientName: 'string',
  recipientPhone: 'string',
  city: 'string',
  district: 'string',
  street: 'string',
  buildingNo: 'string?',
  apartmentNo: 'string?',
  notes: 'string?',
  latitude: 'number',
  longitude: 'number',
};

const PAGINATED: Spec = {
  items: 'array',
  total: 'int',
  page: 'int?',
  limit: 'int?',
  totalPages: 'int',
  hasNext: 'bool',
};

const PAYMENT_INTENT: Spec = {
  paymentId: 'string',
  orderId: 'string',
  method: 'string',
  amount: 'int',
  currency: 'string?',
  provider: 'string?',
  status: 'string',
  redirectUrl: 'string?',
  publishableKey: 'string?',
};

const PAYMENT: Spec = {
  id: 'string',
  orderId: 'string',
  method: 'string',
  status: 'string',
  amount: 'int',
  currency: 'string?',
  provider: 'string?',
  providerPaymentId: 'string?',
  failureCode: 'string?',
  failureMessage: 'string?',
  authorizedAt: 'iso?',
  paidAt: 'iso?',
  failedAt: 'iso?',
  createdAt: 'iso',
};

/** What `ApiException.fromResponse` reads off any non-2xx. */
const ERROR_ENVELOPE: Spec = {
  statusCode: 'int',
  code: 'string',
  message: 'string',
  requestId: 'string?',
  timestamp: 'iso?',
};

/* ------------------------------------------------------------------ flow -- */

/**
 * Signs a customer in without an SMS.
 *
 * The API never returns the code, so the harness rewrites the stored hash to one
 * it knows using the application's own HMAC. The real `/auth/otp/verify` still
 * runs in full; nothing here is a backdoor added to the product.
 */
async function loginCustomer(): Promise<{ accessToken: string; refreshToken: string }> {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (secret === undefined) throw new Error('JWT_REFRESH_SECRET must be set to run this script');

  await prisma.otpCode.deleteMany({ where: { phone: CUSTOMER_PHONE } });

  const request = await call('/auth/otp/request', {
    method: 'POST',
    body: { phone: CUSTOMER_PHONE, purpose: 'login' },
  });
  check(
    'POST /auth/otp/request is reachable without a token',
    request.status === 200,
    request.body,
  );
  // `AuthRepository.requestOtp` reads exactly this one field and nothing else.
  shape('the OTP request answers the expiry the resend timer counts to', request.body, {
    expiresAt: 'iso',
  });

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
  if (verify.status !== 200) throw new Error(`OTP verify failed: ${JSON.stringify(verify.body)}`);

  shape('the verify reply carries the user the app parses', verify.body['user'], {
    id: 'string',
    role: 'string',
    status: 'string',
    fullName: 'string?',
    phone: 'string?',
    email: 'string?',
    locale: 'string?',
    phoneVerifiedAt: 'iso?',
  });
  shape('and the tokens', verify.body['tokens'], {
    accessToken: 'string',
    refreshToken: 'string',
    expiresIn: 'int?',
  });
  check(
    'isNewAccount is stated, so the app never has to ask "register or log in?"',
    typeof verify.body['isNewAccount'] === 'boolean',
    verify.body['isNewAccount'],
  );

  const tokens = verify.body['tokens'] as { accessToken: string; refreshToken: string };
  return tokens;
}

/**
 * Assigned before the first write to branch hours and awaited from both the
 * success path and the top-level catch.
 *
 * A crashed run that leaves a branch open around the clock is not a harmless
 * mess: the next harness would silently skip whatever it tests about a closed
 * branch and report a smaller pass count with no failures.
 */
let restoreBranchHours: (() => Promise<void>) | null = null;

/**
 * Opens the branch under test for the length of the run, remembering exactly
 * the rows it touched so they can be put back.
 *
 * Without this the checkout half of this harness depends on the wall clock: run
 * it outside the seeded opening window and every checkout answers
 * `BRANCH_CLOSED`, which proves nothing about the customer app. The server rule
 * is deliberately left alone - the fixture moves the data the rule reads, which
 * is the same thing `verify-driver.ts` does, so the production check still runs
 * exactly as it would for a real customer.
 */
async function openBranch(branchId: string): Promise<void> {
  const original = await prisma.branchHours.findMany({ where: { branchId } });

  restoreBranchHours = async (): Promise<void> => {
    for (const row of original) {
      await prisma.branchHours.update({
        where: { id: row.id },
        data: { opensAt: row.opensAt, closesAt: row.closesAt, isClosed: row.isClosed },
      });
    }
  };

  await prisma.branchHours.updateMany({
    where: { branchId },
    data: { opensAt: '00:00', closesAt: '23:59', isClosed: false },
  });
}

async function main(): Promise<void> {
  console.log(`\nCustomer app contract verification against ${BASE}\n`);

  // An emptied cart still has a row, so a stale cart from a previous run would
  // hide the "never shopped here" state the app distinguishes with `id == null`.
  const existing = await prisma.user.findFirst({ where: { phone: CUSTOMER_PHONE } });
  if (existing !== null) {
    await prisma.cart.deleteMany({ where: { userId: existing.id } });
    await prisma.address.deleteMany({ where: { userId: existing.id } });
  }

  console.log('\n-- browsing without an account (CatalogRepository)');

  const settings = await call('/settings');
  check('GET /settings is public', settings.status === 200, settings.status);
  // Dotted keys, because this endpoint is the settings *store* rather than a
  // hand-written DTO. `StoreSettings` in the app reads exactly these.
  shape('public settings state the VAT rate the app labels totals with', settings.body, {
    'vat.basis_points': 'int',
    'vat.prices_include_vat': 'bool',
    'currency.code': 'string',
    'support.phone': 'string?',
    'support.email': 'string?',
    'payments.enabled_methods': 'array',
    'orders.cancellation_window_minutes': 'int?',
  });
  const enabledMethods = (settings.body['payments.enabled_methods'] ?? []) as string[];
  check(
    'and which payment methods are on, so the app offers no method that must fail',
    enabledMethods.length > 0 && enabledMethods.every((method) => typeof method === 'string'),
    enabledMethods,
  );

  const branches = await call('/branches');
  check('GET /branches is public', branches.status === 200, branches.status);
  check('and answers a bare array, which `asList` requires', Array.isArray(branches.raw));
  shapeEach('every branch parses as Branch', branches.raw, BRANCH);

  const branchList = (branches.raw ?? []) as Json[];
  const branch = branchList[0];
  if (branch === undefined) throw new Error('No branches; run the seed first.');
  const branchId = branch['id'] as string;

  // Done here, as soon as there is a branch to open, so every assertion below
  // reads the same deterministic fixture rather than the time of day.
  await openBranch(branchId);

  shape('a branch name is a LocalizedText', branch['name'], LOCALIZED);
  shape('and its coordinates parse', branch['coordinates'], {
    latitude: 'number',
    longitude: 'number',
  });
  check(
    'a list branch omits isOpenNow, which the app reads as "not asked" rather than "closed"',
    branch['isOpenNow'] === undefined || branch['isOpenNow'] === null,
    branch['isOpenNow'],
  );

  const nearest = await call(
    `/branches/nearest?latitude=${String(NEAR.latitude)}&longitude=${String(NEAR.longitude)}`,
  );
  check('GET /branches/nearest is public', nearest.status === 200, nearest.status);
  shapeEach('every nearest branch parses as Branch', nearest.raw, {
    ...BRANCH,
    distanceMeters: 'int',
    withinCoverage: 'bool',
  });
  const nearestList = (nearest.raw ?? []) as Json[];
  check(
    'nearest is sorted by distance, since the app shows the first as the default',
    nearestList.every(
      (item, index) =>
        index === 0 ||
        (item['distanceMeters'] as number) >=
          (nearestList[index - 1]?.['distanceMeters'] as number),
    ),
    nearestList.map((item) => item['distanceMeters']),
  );

  const detail = await call(`/branches/${branchId}`);
  check('GET /branches/:id is public', detail.status === 200, detail.status);
  shape('the branch detail parses', detail.body, {
    ...BRANCH,
    hours: 'array',
    isOpenNow: 'bool',
  });
  shapeEach('and its opening hours parse', detail.body['hours'], {
    dayOfWeek: 'int',
    opensAt: 'string',
    closesAt: 'string',
    isClosed: 'bool',
  });
  check(
    'isOpenNow is evaluated by the server, not left to the phone clock',
    typeof detail.body['isOpenNow'] === 'boolean',
    detail.body['isOpenNow'],
  );

  const categories = await call('/categories');
  check('GET /categories is public', categories.status === 200, categories.status);
  shapeEach('every category parses', categories.raw, CATEGORY);
  const roots = (categories.raw ?? []) as Json[];
  const nested = roots.find((item) => ((item['children'] ?? []) as unknown[]).length > 0);
  if (nested === undefined) {
    console.log('  skip  nested category check - the seed has no subcategories');
  } else {
    shapeEach('a nested child parses as a Category too', nested['children'], CATEGORY);
  }

  const products = await call(`/products?branchId=${branchId}&page=1&limit=20&sortBy=relevance`);
  check('GET /products is public', products.status === 200, products.status);
  shape('the product page is a Paginated envelope', products.body, PAGINATED);
  shapeEach('every product parses', products.body['items'], PRODUCT);

  const productList = (products.body['items'] ?? []) as Json[];
  // The dearest purchasable line, so clearing the branch minimum later takes the
  // fewest units and stays well clear of both the stock on the shelf and the
  // per-line cap.
  const purchasable = productList
    .filter((item) => item['isPurchasable'] === true && item['inStock'] === true)
    .sort((a, b) => (b['price'] as number) - (a['price'] as number))[0];
  if (purchasable === undefined) throw new Error('No purchasable product; run the seed first.');
  const productId = purchasable['id'] as string;

  // A basket under the branch floor cannot check out, and the refusal that
  // produces is a different one from the refusals this harness is here to test.
  const minimum = branch['minimumOrderAmount'] as number;
  const bulkQuantity = Math.ceil(minimum / (purchasable['price'] as number)) + 1;

  check(
    'stockQuantity is withheld from customers - how full a shelf is, is the store\u2019s business',
    productList.every((item) => item['stockQuantity'] === undefined),
  );

  const branchless = await call('/products?page=1&limit=1');
  check(
    'asking for a price without a branch is refused - a price is a property of a shelf',
    branchless.status === 400 || branchless.status === 422,
    branchless.status,
  );
  shape('and the refusal is the envelope the app decodes', branchless.body, ERROR_ENVELOPE);

  const productDetail = await call(`/products/${productId}?branchId=${branchId}`);
  check('GET /products/:id is public', productDetail.status === 200, productDetail.status);
  shape('the product detail parses, with its detail-only fields', productDetail.body, {
    ...PRODUCT,
    description: 'object?',
    barcode: 'string?',
    basePrice: 'int?',
  });

  console.log('\n-- refusals before signing in (the app relies on 401, not on hiding buttons)');

  for (const path of ['/cart?branchId=' + branchId, '/auth/me', '/addresses', '/orders']) {
    const anonymous = await call(path);
    check(`GET ${path.split('?')[0] ?? path} without a token is 401`, anonymous.status === 401, {
      status: anonymous.status,
    });
  }

  console.log('\n-- signing in (AuthRepository)');
  const tokens = await loginCustomer();
  const token = tokens.accessToken;

  const browserVerify = await call('/auth/otp/verify', {
    method: 'POST',
    mobile: false,
    body: { phone: CUSTOMER_PHONE, code: OTP_CODE },
  });
  check(
    'a consumed code cannot be replayed, whatever the client claims to be',
    browserVerify.status >= 400 && browserVerify.status < 500,
    browserVerify.status,
  );
  shape('and the refusal is the envelope the app decodes', browserVerify.body, ERROR_ENVELOPE);

  const me = await call('/auth/me', { token });
  check('GET /auth/me accepts the issued access token', me.status === 200, me.body);
  check(
    // An unknown phone that passes an OTP becomes a customer and nothing else.
    // Now that `driver` is a real role reached through this same OTP endpoint,
    // this assertion is load-bearing rather than decorative: it is what proves
    // auto-registration did not widen along with it.
    'and reports the customer role - an OTP never mints a driver',
    me.body['role'] === 'customer',
    me.body['role'],
  );

  const profile = await call('/auth/me/profile', {
    method: 'POST',
    token,
    body: { fullName: 'عميل التحقق', email: null, locale: 'ar' },
  });
  check('POST /auth/me/profile completes the account', profile.status === 200, profile.body);
  check('the name is stored', profile.body['fullName'] === 'عميل التحقق', profile.body['fullName']);
  check(
    'an explicit null email clears the field rather than storing ""',
    profile.body['email'] === null,
    profile.body['email'],
  );

  console.log('\n-- addresses (AddressRepository)');

  const draft = {
    label: 'home',
    recipientName: 'عميل التحقق',
    recipientPhone: CUSTOMER_PHONE,
    city: 'أبها',
    district: 'المنسك',
    street: 'طريق الملك عبدالله',
    coordinates: NEAR,
    buildingNo: '4210',
    apartmentNo: null,
    additionalNumber: null,
    postalCode: null,
    notes: null,
    isDefault: true,
  };

  const created = await call('/addresses', { method: 'POST', token, body: draft });
  check(
    'POST /addresses creates one',
    created.status === 201 || created.status === 200,
    created.body,
  );
  shape('the created address parses', created.body, ADDRESS);
  const addressId = created.body['id'] as string;
  check(
    'the first address is the default whatever was asked for',
    created.body['isDefault'] === true,
  );

  const addresses = await call('/addresses', { token });
  check('GET /addresses answers a bare array', Array.isArray(addresses.raw));
  shapeEach('every saved address parses', addresses.raw, ADDRESS);

  const patched = await call(`/addresses/${addressId}`, {
    method: 'PATCH',
    token,
    body: { ...draft, district: 'الخالدية' },
  });
  check('PATCH /addresses/:id edits it', patched.body['district'] === 'الخالدية', patched.body);

  const promoted = await call(`/addresses/${addressId}/default`, { method: 'PUT', token });
  check('PUT /addresses/:id/default answers the address', promoted.status === 200, promoted.status);
  shape('and it still parses', promoted.body, ADDRESS);

  const foreign = await call(`/addresses/${randomUUID()}`, { method: 'PUT', token });
  check(
    'an address that is not yours is 404, not someone else\u2019s data',
    foreign.status === 404,
    foreign.status,
  );

  console.log('\n-- the cart (CartRepository)');

  const emptyCart = await call(`/cart?branchId=${branchId}`, { token });
  check(
    'GET /cart is 200 before anything was ever added',
    emptyCart.status === 200,
    emptyCart.body,
  );
  shape('the empty cart parses', emptyCart.body, CART);
  check(
    'a cart never shopped in has a null id, which the app shows as "start shopping"',
    emptyCart.body['id'] === null,
    emptyCart.body['id'],
  );

  const added = await call(`/cart/items?branchId=${branchId}`, {
    method: 'POST',
    token,
    body: { productId, quantity: 2 },
  });
  check('POST /cart/items adds a line', added.status === 200 || added.status === 201, added.body);
  shape('the reply is the whole cart, not an acknowledgement', added.body, CART);
  shapeEach('and every line parses', added.body['items'], CART_LINE);
  check('the cart now has an id', typeof added.body['id'] === 'string', added.body['id']);

  const line = ((added.body['items'] ?? []) as Json[])[0] ?? {};
  check(
    'the server prices the line; the client sent no price',
    (line['lineTotal'] as number) === (line['unitPrice'] as number) * (line['quantity'] as number),
    line,
  );

  const priced = await call(`/cart/items?branchId=${branchId}`, {
    method: 'POST',
    token,
    body: { productId, quantity: 1, unitPrice: 1, price: 1 },
  });
  const pricedLine = ((priced.body['items'] ?? []) as Json[]).find(
    (item) => item['productId'] === productId,
  );
  check(
    'a client-sent price is ignored, not honoured',
    (pricedLine?.['unitPrice'] as number) === (purchasable['price'] as number),
    { sent: 1, stored: pricedLine?.['unitPrice'], catalogue: purchasable['price'] },
  );

  const setQuantity = await call(`/cart/items/${productId}?branchId=${branchId}`, {
    method: 'PATCH',
    token,
    body: { quantity: 2 },
  });
  check('PATCH /cart/items/:productId sets the exact quantity', setQuantity.status === 200);
  check(
    'and it is the quantity asked for, not an increment',
    ((setQuantity.body['items'] ?? []) as Json[])[0]?.['quantity'] === 2,
    setQuantity.body['items'],
  );

  const negative = await call(`/cart/items/${productId}?branchId=${branchId}`, {
    method: 'PATCH',
    token,
    body: { quantity: -1 },
  });
  check(
    'a negative quantity is refused',
    negative.status === 422 || negative.status === 400,
    negative.status,
  );
  shape('with the envelope the app decodes', negative.body, ERROR_ENVELOPE);

  const unknown = await call(`/cart/items?branchId=${branchId}`, {
    method: 'POST',
    token,
    body: { productId: randomUUID(), quantity: 1 },
  });
  check(
    'a well-formed id for a product that does not exist is 404',
    unknown.status === 404,
    unknown.status,
  );

  // The house convention: 422 with `details` is a field the form can highlight,
  // 404 is a well-formed request for something that is not there. An id that is
  // not a UUID never reaches the service, so it is the former.
  const malformed = await call(`/cart/items?branchId=${branchId}`, {
    method: 'POST',
    token,
    body: { productId: 'not-a-uuid', quantity: 1 },
  });
  check('an id that is not a UUID is 422, not 404', malformed.status === 422, malformed.status);
  check(
    'and carries the field map the form highlights',
    typeof malformed.body['details'] === 'object' && malformed.body['details'] !== null,
    malformed.body['details'],
  );

  console.log('\n-- the quote (CartRepository.quote)');

  // Up to the branch floor, so what follows tests checkout rather than the
  // minimum-order gate.
  const stocked = await call(`/cart/items/${productId}?branchId=${branchId}`, {
    method: 'PATCH',
    token,
    body: { quantity: bulkQuantity },
  });
  check(
    `the basket clears the branch minimum at ${String(bulkQuantity)} units`,
    (stocked.body['subtotal'] as number) >= minimum,
    { subtotal: stocked.body['subtotal'], minimum },
  );

  const quote = await call('/cart/quote', {
    method: 'POST',
    token,
    body: { branchId, fulfillmentType: 'delivery', addressId },
  });
  check('POST /cart/quote prices the basket', quote.status === 200, quote.body);
  shape('the quote parses', quote.body, QUOTE);
  shape('its totals parse', quote.body['totals'], TOTALS);

  const totals = quote.body['totals'] as Record<string, number>;
  check(
    'the total is subtotal - discount + delivery, computed by the server',
    totals['total'] === totals['subtotal']! - totals['discount']! + totals['deliveryFee']!,
    totals,
  );
  check(
    'VAT is 15% extracted from a VAT-inclusive gross, not added on top',
    totals['vatAmount'] ===
      Math.round(
        (totals['taxableAmount']! * totals['vatBasisPoints']!) /
          (10000 + totals['vatBasisPoints']!),
      ),
    totals,
  );
  check(
    'canCheckout is stated by the server rather than inferred by the app',
    typeof quote.body['canCheckout'] === 'boolean',
    quote.body['canCheckout'],
  );

  const badCoupon = await call('/cart/quote', {
    method: 'POST',
    token,
    body: { branchId, fulfillmentType: 'delivery', addressId, couponCode: 'NOPE-NOT-A-CODE' },
  });
  check(
    'a rejected coupon does not fail the quote - the customer still sees a total',
    badCoupon.status === 200,
    badCoupon.status,
  );
  shape('the rejection is reported beside the code they typed', badCoupon.body['couponError'], {
    code: 'string',
    message: 'string',
  });
  check('and no discount was applied', (badCoupon.body['totals'] as Json)['discount'] === 0);

  const pickup = await call('/cart/quote', {
    method: 'POST',
    token,
    body: { branchId, fulfillmentType: 'pickup' },
  });
  check('a pickup quote needs no address', pickup.status === 200, pickup.body);
  check(
    'pickup is not charged a delivery fee',
    (pickup.body['totals'] as Json)['deliveryFee'] === 0,
    pickup.body['totals'],
  );
  check(
    'and coverage is null for pickup - "not asked", not "out of range"',
    pickup.body['withinCoverage'] === null || pickup.body['withinCoverage'] === undefined,
    pickup.body['withinCoverage'],
  );

  console.log('\n-- checkout (OrderRepository)');

  const noKey = await call('/orders/checkout', {
    method: 'POST',
    token,
    body: { branchId, fulfillmentType: 'delivery', addressId, paymentMethod: 'cod', locale: 'ar' },
  });
  check(
    'checkout without an Idempotency-Key is refused',
    noKey.status === 400 || noKey.status === 422,
    noKey.status,
  );

  const wrongTotal = await call('/orders/checkout', {
    method: 'POST',
    token,
    idempotencyKey: randomUUID(),
    body: {
      branchId,
      fulfillmentType: 'delivery',
      addressId,
      paymentMethod: 'cod',
      expectedTotal: 1,
      locale: 'ar',
    },
  });
  check(
    'a total the client showed that no longer matches is 409 PRICE_CHANGED',
    wrongTotal.status === 409 && wrongTotal.body['code'] === 'PRICE_CHANGED',
    { status: wrongTotal.status, code: wrongTotal.body['code'] },
  );

  const key = randomUUID();
  const checkoutBody = {
    branchId,
    fulfillmentType: 'delivery',
    addressId,
    paymentMethod: 'cod',
    expectedTotal: totals['total'],
    locale: 'ar',
  };

  const order = await call('/orders/checkout', {
    method: 'POST',
    token,
    idempotencyKey: key,
    body: checkoutBody,
  });
  check(
    'POST /orders/checkout places the order',
    order.status === 201 || order.status === 200,
    order.body,
  );
  shape('the order parses', order.body, ORDER);
  shapeEach('every order item parses', order.body['items'], ORDER_ITEM);
  shape('the order totals parse', order.body['totals'], TOTALS);
  shape('and the frozen address snapshot parses', order.body['deliveryAddress'], ADDRESS_SNAPSHOT);

  // Everything from here to the end of the run is about *this* order, so a
  // refused checkout has to be reported as a refused checkout. Reaching into
  // `order.body['totals']` when the body is an error envelope used to throw a
  // TypeError on an undefined index, which named the line rather than the
  // reason and lost the tally with it.
  const orderTotals = order.body['totals'];
  if (typeof order.body['id'] !== 'string' || !isKind(orderTotals, 'object')) {
    check('checkout returned an order for the rest of the journey to assert against', false, {
      status: order.status,
      code: order.body['code'],
      message: order.body['message'],
    });
    // `code` and `message` are strings on the wire, but `body` is typed loosely
    // enough that anything else would stringify to [object Object] - and an
    // error about an error is the last place to lose the reason.
    const code = order.body['code'];
    const message = order.body['message'];
    throw new Error(
      `Checkout placed no order: HTTP ${String(order.status)} ` +
        `${typeof code === 'string' ? code : 'no code'} - ` +
        `${typeof message === 'string' ? message : JSON.stringify(order.body)}. ` +
        'The order, tracking, cancellation and notification sections below all act on that order, ' +
        'so they are abandoned rather than reported as passes.',
    );
  }

  const orderId = order.body['id'];
  check(
    'the order was priced by the server, matching the quote it was placed against',
    (orderTotals as Json)['total'] === totals['total'],
    { order: (orderTotals as Json)['total'], quote: totals['total'] },
  );
  check(
    'a cash order is placed unpaid rather than pretending to be settled',
    order.body['paymentStatus'] === 'pending' && order.body['paymentMethod'] === 'cod',
    { paymentStatus: order.body['paymentStatus'], paymentMethod: order.body['paymentMethod'] },
  );

  const replay = await call('/orders/checkout', {
    method: 'POST',
    token,
    idempotencyKey: key,
    body: checkoutBody,
  });
  check(
    'replaying the same key returns the same order rather than placing a second',
    replay.body['id'] === orderId,
    { first: orderId, second: replay.body['id'] },
  );

  const emptied = await call(`/cart?branchId=${branchId}`, { token });
  check(
    'checkout emptied the cart, so the badge clears without the app being told twice',
    ((emptied.body['items'] ?? []) as unknown[]).length === 0,
    emptied.body['items'],
  );

  const emptyCheckout = await call('/orders/checkout', {
    method: 'POST',
    token,
    idempotencyKey: randomUUID(),
    body: checkoutBody,
  });
  check(
    'checking out an empty cart is 409 CART_EMPTY',
    emptyCheckout.status === 409 && emptyCheckout.body['code'] === 'CART_EMPTY',
    { status: emptyCheckout.status, code: emptyCheckout.body['code'] },
  );

  console.log('\n-- tracking and history (OrderRepository)');

  const tracked = await call(`/orders/${orderId}`, { token });
  check('GET /orders/:id is the tracking poll', tracked.status === 200, tracked.status);
  shape('and parses as the same Order', tracked.body, ORDER);

  const history = await call('/orders?page=1&limit=20', { token });
  check('GET /orders lists the customer\u2019s own orders', history.status === 200, history.status);
  shape('the history is a Paginated envelope', history.body, PAGINATED);
  shapeEach('every listed order parses', history.body['items'], ORDER);
  check(
    'the order just placed is in it',
    ((history.body['items'] ?? []) as Json[]).some((item) => item['id'] === orderId),
  );

  const filtered = await call('/orders?page=1&limit=20&status=delivered', { token });
  check('the status filter is accepted', filtered.status === 200, filtered.status);
  check(
    'and filters - a pending order is not in the delivered list',
    !((filtered.body['items'] ?? []) as Json[]).some((item) => item['id'] === orderId),
  );

  const someoneElse = await call(`/orders/${randomUUID()}`, { token });
  check('another customer\u2019s order is 404', someoneElse.status === 404, someoneElse.status);

  console.log('\n-- payments (PaymentRepository)');

  const cashIntent = await call(`/orders/${orderId}/payments`, {
    method: 'POST',
    token,
    idempotencyKey: randomUUID(),
    body: { returnUrl: 'jackmarket://payment-return' },
  });
  check(
    'cash on delivery never reaches the provider',
    cashIntent.status === 400 && cashIntent.body['code'] === 'PAYMENT_METHOD_UNAVAILABLE',
    { status: cashIntent.status, code: cashIntent.body['code'] },
  );
  shape('and says so in the envelope', cashIntent.body, ERROR_ENVELOPE);

  const payments = await call(`/orders/${orderId}/payments`, { token });
  check('GET /orders/:id/payments answers a bare array', Array.isArray(payments.raw), payments.raw);
  check(
    'and it is empty on a cash order - no attempt was ever made',
    Array.isArray(payments.raw) && payments.raw.length === 0,
    payments.raw,
  );

  // A second order, paid by card, so the intent shape is exercised for real.
  await call(`/cart/items?branchId=${branchId}`, {
    method: 'POST',
    token,
    body: { productId, quantity: bulkQuantity },
  });
  const cardQuote = await call('/cart/quote', {
    method: 'POST',
    token,
    body: { branchId, fulfillmentType: 'delivery', addressId },
  });
  const cardOrder = await call('/orders/checkout', {
    method: 'POST',
    token,
    idempotencyKey: randomUUID(),
    body: {
      branchId,
      fulfillmentType: 'delivery',
      addressId,
      paymentMethod: 'card',
      expectedTotal: (cardQuote.body['totals'] as Json)['total'],
      locale: 'ar',
    },
  });
  check(
    'a card order is placed',
    cardOrder.status === 201 || cardOrder.status === 200,
    cardOrder.body,
  );
  const cardOrderId = cardOrder.body['id'] as string;

  const intentKey = randomUUID();
  const intent = await call(`/orders/${cardOrderId}/payments`, {
    method: 'POST',
    token,
    idempotencyKey: intentKey,
    body: { method: 'card', returnUrl: 'jackmarket://payment-return' },
  });
  check(
    'POST /orders/:id/payments creates an intent',
    intent.status === 201 || intent.status === 200,
    intent.body,
  );
  shape('the intent parses as PaymentIntent', intent.body, PAYMENT_INTENT);
  check(
    'the amount comes from the order, since the request never named one',
    intent.body['amount'] === (cardOrder.body['totals'] as Json)['total'],
    { intent: intent.body['amount'], order: (cardOrder.body['totals'] as Json)['total'] },
  );
  check(
    'no secret key is ever sent to the device',
    !JSON.stringify(intent.body).includes('sk_'),
    Object.keys(intent.body),
  );

  const intentReplay = await call(`/orders/${cardOrderId}/payments`, {
    method: 'POST',
    token,
    idempotencyKey: intentKey,
    body: { method: 'card', returnUrl: 'jackmarket://payment-return' },
  });
  check(
    'replaying the key returns the same attempt rather than charging twice',
    intentReplay.body['paymentId'] === intent.body['paymentId'],
    { first: intent.body['paymentId'], second: intentReplay.body['paymentId'] },
  );

  const attempts = await call(`/orders/${cardOrderId}/payments`, { token });
  shapeEach('every attempt parses as Payment', attempts.raw, PAYMENT);

  console.log('\n-- cancelling (OrderRepository.cancel)');

  const cancelled = await call(`/orders/${cardOrderId}/cancel`, {
    method: 'POST',
    token,
    body: { reason: 'تحقق آلي' },
  });
  check('POST /orders/:id/cancel answers the order', cancelled.status === 200, cancelled.body);
  shape('and it still parses', cancelled.body, ORDER);
  check(
    'the order is cancelled',
    cancelled.body['status'] === 'cancelled',
    cancelled.body['status'],
  );
  check('with the reason recorded', cancelled.body['cancellationReason'] === 'تحقق آلي');

  const cancelAgain = await call(`/orders/${cardOrderId}/cancel`, {
    method: 'POST',
    token,
    body: {},
  });
  check(
    'cancelling twice is 409 - a well-formed request the state refuses',
    cancelAgain.status === 409,
    { status: cancelAgain.status, code: cancelAgain.body['code'] },
  );

  console.log('\n-- authorization (the app is not the only thing stopping this)');

  const staffRoutes = ['/orders/manage?limit=1', '/products/manage?limit=1', '/users?limit=1'];
  for (const path of staffRoutes) {
    const refused = await call(path, { token });
    check(`a customer token is refused ${path.split('?')[0] ?? path}`, refused.status === 403, {
      status: refused.status,
    });
  }

  const garbage = await call('/auth/me', { token: 'not.a.real.token' });
  check('a forged token is 401', garbage.status === 401, garbage.status);
  shape('and answers the envelope, not an HTML error page', garbage.body, ERROR_ENVELOPE);

  console.log('\n-- signing out');

  const loggedOut = await call('/auth/logout', {
    method: 'POST',
    body: { refreshToken: tokens.refreshToken },
  });
  check(
    'POST /auth/logout revokes the session',
    loggedOut.status === 200 || loggedOut.status === 204,
    {
      status: loggedOut.status,
    },
  );

  const afterLogout = await call('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: tokens.refreshToken },
  });
  check('and the refresh token no longer rotates', afterLogout.status === 401, {
    status: afterLogout.status,
    code: afterLogout.body['code'],
  });

  if (restoreBranchHours !== null) await restoreBranchHours();
}

main()
  .then(async () => {
    await prisma.$disconnect();
    console.log(`\n${String(passed)} passed, ${String(failed)} failed\n`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error(error);
    if (restoreBranchHours !== null) {
      try {
        await restoreBranchHours();
        console.error('Branch hours restored.');
      } catch (restoreError: unknown) {
        console.error('Could not restore branch hours:', restoreError);
      }
    }
    await prisma.$disconnect();
    // Printed on this path too: an abandoned run still proved whatever it got
    // through, and the counts say how far it got.
    console.log(`\n${String(passed)} passed, ${String(failed)} failed\n`);
    process.exit(1);
  });
