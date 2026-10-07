/**
 * Every route in both dashboards, rendered.
 *
 * "No broken routes" is a rule that a type checker cannot enforce: a page
 * compiles perfectly while asking the API for a field it stopped returning, and
 * the first anyone hears of it is a 500 in front of whoever opened the screen.
 * This walks the whole navigation of each dashboard with a real session and
 * insists on a 200 that is not an error boundary.
 *
 * The session cookie is minted here from a genuine staff login rather than by
 * driving the sign-in form. That is not a shortcut past the guard: the cookie is
 * base64 JSON of the very tokens the API issued - it is unsigned by design,
 * because it carries the credentials it would be protecting - and every request
 * behind it is still verified by the API in full.
 *
 * Prerequisites: the API on 4000, the Employee Dashboard on 3001 and the Admin
 * Dashboard on 3002, each built and started.
 */

const API = process.env.API_URL ?? 'http://localhost:4000/api/v1';
const EMPLOYEE = process.env.EMPLOYEE_URL ?? 'http://localhost:3001';
const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3002';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@jackmarket.sa';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe!2026';
const STAFF_PASSWORD = process.env.SEED_EMPLOYEE_PASSWORD ?? 'ChangeMe!2026';

type Tokens = { accessToken: string; refreshToken: string };
type LoginResponse = { user: { email: string; role: string }; tokens: Tokens };
type Identified = { id: string };

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${label}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${label}${detail === '' ? '' : ` - ${detail}`}`);
  }
}

async function login(email: string, password: string): Promise<LoginResponse> {
  const response = await fetch(`${API}/auth/staff/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-client': 'server' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) {
    throw new Error(
      `Login failed for ${email}: ${String(response.status)} ${await response.text()}`,
    );
  }
  return (await response.json()) as LoginResponse;
}

/** Exactly the shape `writeSession` stores, filled with real tokens. */
function cookieFor(name: string, tokens: Tokens): string {
  const wire = {
    a: tokens.accessToken,
    r: tokens.refreshToken,
    e: Date.now() + 10 * 60 * 1000,
  };
  return `${name}=${Buffer.from(JSON.stringify(wire)).toString('base64')}`;
}

async function get<T>(path: string, token: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}`, 'x-client': 'server' },
  });
  if (!response.ok) throw new Error(`GET ${path} answered ${String(response.status)}`);
  return (await response.json()) as T;
}

async function render(origin: string, cookie: string, route: string): Promise<void> {
  const response = await fetch(`${origin}${route}`, { headers: { cookie }, redirect: 'manual' });

  if (response.status !== 200) {
    check(route, false, `status ${String(response.status)}`);
    return;
  }

  // Next answers 200 with the error boundary when a server component throws, so
  // the status alone is not evidence that anything rendered.
  const html = await response.text();
  const boundary = html.includes('Application error') || html.includes('server-side exception');
  check(route, !boundary, boundary ? 'rendered the error boundary' : '');
}

async function main(): Promise<void> {
  console.log('signing in');
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check(`admin login returns the admin role`, admin.user.role === 'admin', admin.user.role);
  const adminCookie = cookieFor('jm_adm_session', admin.tokens);
  const adminToken = admin.tokens.accessToken;

  const branches = await get<Identified[]>('/branches/manage', adminToken);
  const branch = branches[0];
  if (branch === undefined) throw new Error('No branches; run the seed first.');

  const [coupons, couriers, orders, products, staff] = await Promise.all([
    get<{ items: Identified[] }>('/coupons?limit=1', adminToken),
    get<Identified[]>(`/couriers?branchId=${branch.id}&activeOnly=false`, adminToken),
    get<{ items: Identified[] }>('/orders/manage?limit=1', adminToken),
    get<{ items: Identified[] }>(`/products/manage?branchId=${branch.id}&limit=1`, adminToken),
    get<{ items: Identified[] }>('/users?role=employee,admin&limit=1', adminToken),
  ]);

  console.log('\nadmin dashboard');
  const withBranch = `?branchId=${branch.id}`;
  const adminRoutes = [
    '/',
    '/settings',
    '/reports',
    `/reports?range=month&branchId=${branch.id}`,
    '/orders',
    '/orders?status=delivered',
    '/coupons',
    '/coupons/new',
    '/couriers',
    '/branches',
    '/branches/new',
    '/categories',
    '/staff',
    '/users',
    `/products${withBranch}`,
    `/products/new${withBranch}`,
    `/inventory${withBranch}`,
    ...optional(`/branches/${branch.id}`, branch, 'branch'),
    ...optional(`/coupons/${coupons.items[0]?.id ?? ''}`, coupons.items[0], 'coupon'),
    ...optional(`/couriers/${couriers[0]?.id ?? ''}`, couriers[0], 'courier'),
    ...optional(`/orders/${orders.items[0]?.id ?? ''}`, orders.items[0], 'order'),
    ...optional(
      `/products/${products.items[0]?.id ?? ''}${withBranch}`,
      products.items[0],
      'product',
    ),
    ...optional(`/staff/${staff.items[0]?.id ?? ''}`, staff.items[0], 'employee'),
  ];

  for (const route of adminRoutes) await render(ADMIN, adminCookie, route);

  console.log('\nemployee dashboard');
  const employeeAccount = await get<{ items: Array<{ email: string | null }> }>(
    '/users?role=employee&limit=1',
    adminToken,
  );
  const employeeEmail = employeeAccount.items[0]?.email;
  if (employeeEmail === null || employeeEmail === undefined) {
    throw new Error('No employee account; run the seed first.');
  }

  const employee = await login(employeeEmail, STAFF_PASSWORD);
  check('employee login returns the employee role', employee.user.role === 'employee');
  const employeeCookie = cookieFor('jm_emp_session', employee.tokens);

  const employeeOrders = await get<{ items: Identified[] }>(
    '/orders/manage?limit=1',
    employee.tokens.accessToken,
  );
  const employeeProducts = await get<{ items: Identified[] }>(
    '/products/manage?limit=1',
    employee.tokens.accessToken,
  );

  const employeeRoutes = [
    '/',
    '/orders',
    '/orders?status=confirmed',
    '/products',
    '/inventory',
    '/reports',
    '/reports?range=week',
    ...optional(`/orders/${employeeOrders.items[0]?.id ?? ''}`, employeeOrders.items[0], 'order'),
    ...optional(
      `/products/${employeeProducts.items[0]?.id ?? ''}`,
      employeeProducts.items[0],
      'product',
    ),
  ];

  for (const route of employeeRoutes) await render(EMPLOYEE, employeeCookie, route);

  console.log('\ngating');
  await refused(ADMIN, '/settings');
  await refused(EMPLOYEE, '/orders');

  // An employee's cookie must not open the Admin Dashboard. Hiding the links
  // would still leave every admin screen one typed URL away.
  const crossed = await fetch(`${ADMIN}/settings`, {
    headers: { cookie: cookieFor('jm_adm_session', employee.tokens) },
    redirect: 'manual',
  });
  check(
    'an employee token is turned away from the Admin Dashboard',
    crossed.status === 307 || crossed.status === 302,
    `status ${String(crossed.status)}`,
  );
}

/**
 * A detail route can only be walked if a record exists to walk it with.
 *
 * The skip is announced rather than swallowed. A harness whose count quietly
 * drops from 35 to 33 because the database happened to be empty is a harness
 * that stops proving anything without ever saying so.
 */
function optional(route: string, entity: unknown, what: string): string[] {
  if (entity !== undefined) return [route];
  console.log(`  skip ${route.replace(/\/$/, '')} - no ${what} in the database`);
  return [];
}

async function refused(origin: string, route: string): Promise<void> {
  const response = await fetch(`${origin}${route}`, { redirect: 'manual' });
  const location = response.headers.get('location') ?? '';
  check(
    `${origin}${route} without a session redirects to the sign-in page`,
    (response.status === 307 || response.status === 302) && location.includes('/login'),
    `status ${String(response.status)} -> ${location}`,
  );
}

main()
  .then(() => {
    console.log(`\n${String(passed)} passed, ${String(failed)} failed`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
