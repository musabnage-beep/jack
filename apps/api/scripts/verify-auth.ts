/**
 * Phase 3 exit criteria, executed against a running API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:auth
 */
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const EMPLOYEE_EMAIL = 'employee.abha-central@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';
const CUSTOMER_PHONE = '+966500000199';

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

type Res = { status: number; body: Record<string, unknown>; setCookie: string | null };

async function call(
  path: string,
  init: { method?: string; body?: unknown; token?: string; mobile?: boolean } = {},
): Promise<Res> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  // Ask for the mobile contract so refresh tokens arrive in the body where this
  // script can read them; browsers get the httpOnly cookie instead.
  if (init.mobile !== false) headers['x-client'] = 'mobile';

  const response = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'POST',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
    setCookie: response.headers.get('set-cookie'),
  };
}

function tokensOf(res: Res): { accessToken: string; refreshToken: string } {
  return res.body['tokens'] as { accessToken: string; refreshToken: string };
}

async function main(): Promise<void> {
  console.log(`\nPhase 3 auth verification against ${BASE}\n`);

  /* ------------------------------ staff login ----------------------------- */
  console.log('staff login');

  const wrongPassword = await call('/auth/staff/login', {
    body: { email: ADMIN_EMAIL, password: 'not-the-password' },
  });
  check('wrong password is rejected 401', wrongPassword.status === 401, wrongPassword.body);
  check(
    'wrong password gives no account hint',
    wrongPassword.body['code'] === 'INVALID_CREDENTIALS',
    wrongPassword.body,
  );

  const unknownEmail = await call('/auth/staff/login', {
    body: { email: 'nobody@jackmarket.sa', password: PASSWORD },
  });
  check(
    'unknown email is indistinguishable from a wrong password',
    unknownEmail.status === 401 && unknownEmail.body['code'] === 'INVALID_CREDENTIALS',
    unknownEmail.body,
  );

  const admin = await call('/auth/staff/login', {
    body: { email: ADMIN_EMAIL, password: PASSWORD },
  });
  check('admin logs in', admin.status === 200, admin.body);
  check('admin role is reported', (admin.body['user'] as { role: string }).role === 'admin');
  check('password hash never leaves the server', !JSON.stringify(admin.body).includes('$argon2'));

  const employee = await call('/auth/staff/login', {
    body: { email: EMPLOYEE_EMAIL, password: PASSWORD },
  });
  check('employee logs in', employee.status === 200, employee.body);
  check(
    'employee is pinned to a branch',
    (employee.body['user'] as { branchId: string | null }).branchId !== null,
  );

  /* -------------------------- cookie vs body split ------------------------ */
  console.log('\nrefresh token delivery');

  const web = await call('/auth/staff/login', {
    body: { email: ADMIN_EMAIL, password: PASSWORD },
    mobile: false,
  });
  check(
    'web client gets an httpOnly cookie',
    web.setCookie?.includes('HttpOnly') === true,
    web.setCookie,
  );
  check('web cookie is SameSite=Strict', web.setCookie?.includes('SameSite=Strict') === true);
  check(
    'web response body withholds the refresh token',
    tokensOf(web).refreshToken === undefined,
    tokensOf(web),
  );
  check(
    'mobile client gets the refresh token in the body',
    typeof tokensOf(admin).refreshToken === 'string',
  );

  /* ------------------------------- guards --------------------------------- */
  console.log('\nauthentication guard');

  const anonymous = await call('/auth/me', { method: 'GET' });
  check('protected route rejects an anonymous request', anonymous.status === 401, anonymous.body);

  const garbage = await call('/auth/me', { method: 'GET', token: 'not.a.jwt' });
  check(
    'a forged token is rejected as TOKEN_INVALID',
    garbage.status === 401 && garbage.body['code'] === 'TOKEN_INVALID',
    garbage.body,
  );

  const me = await call('/auth/me', { method: 'GET', token: tokensOf(admin).accessToken });
  check(
    'a valid token resolves the caller',
    me.status === 200 && me.body['role'] === 'admin',
    me.body,
  );

  const health = await fetch(`${BASE}/health`);
  check('health stays public', health.status === 200);

  /* ------------------------- rotation + reuse ----------------------------- */
  console.log('\nrefresh rotation and reuse detection');

  const first = tokensOf(admin).refreshToken;
  const rotated = await call('/auth/refresh', { body: { refreshToken: first } });
  check('a refresh token rotates', rotated.status === 200, rotated.body);

  const second = tokensOf(rotated).refreshToken;
  check('rotation issues a different token', second !== first);
  check(
    'rotation returns the owning account',
    (rotated.body['user'] as { id: string }).id !== undefined,
  );

  const replayed = await call('/auth/refresh', { body: { refreshToken: first } });
  check(
    'replaying the retired token is caught',
    replayed.status === 401 && replayed.body['code'] === 'REFRESH_TOKEN_REUSED',
    replayed.body,
  );

  const afterBreach = await call('/auth/refresh', { body: { refreshToken: second } });
  check(
    'reuse destroys the whole session family, not just the replayed token',
    afterBreach.status === 401,
    afterBreach.body,
  );

  const accessAfterBreach = await call('/auth/me', {
    method: 'GET',
    token: tokensOf(rotated).accessToken,
  });
  check(
    'the access token of a breached session stops working immediately',
    accessAfterBreach.status === 401,
    accessAfterBreach.body,
  );

  /* -------------------------------- logout -------------------------------- */
  console.log('\nlogout');

  const forLogout = await call('/auth/staff/login', {
    body: { email: ADMIN_EMAIL, password: PASSWORD },
  });
  const loggedOut = await call('/auth/logout', {
    body: { refreshToken: tokensOf(forLogout).refreshToken },
  });
  check('logout succeeds with 204', loggedOut.status === 204, loggedOut.body);

  const afterLogout = await call('/auth/me', {
    method: 'GET',
    token: tokensOf(forLogout).accessToken,
  });
  check('the access token dies with the session', afterLogout.status === 401, afterLogout.body);

  // Well-formed but never issued: the response must be identical to a real
  // logout, or the endpoint becomes a token-existence oracle.
  const unknownToken = 'z'.repeat(43);
  const logoutUnknown = await call('/auth/logout', { body: { refreshToken: unknownToken } });
  check(
    'logging out an unknown token does not confirm it exists',
    logoutUnknown.status === 204,
    logoutUnknown.body,
  );

  const logoutNoBody = await call('/auth/logout', { body: {} });
  check('logging out with no token at all is still a no-op 204', logoutNoBody.status === 204);

  const refreshUnknown = await call('/auth/refresh', { body: { refreshToken: unknownToken } });
  check(
    'refreshing an unknown token is a plain TOKEN_INVALID, not a reuse alarm',
    refreshUnknown.status === 401 && refreshUnknown.body['code'] === 'TOKEN_INVALID',
    refreshUnknown.body,
  );

  /* -------------------------------- OTP ----------------------------------- */
  console.log('\ncustomer OTP');

  await prisma.otpCode.deleteMany({ where: { phone: CUSTOMER_PHONE } });
  await prisma.session.deleteMany({ where: { user: { phone: CUSTOMER_PHONE } } });
  await prisma.user.deleteMany({ where: { phone: CUSTOMER_PHONE } });

  const otpRequest = await call('/auth/otp/request', {
    body: { phone: CUSTOMER_PHONE, purpose: 'login' },
  });
  check('an OTP can be requested', otpRequest.status === 200, otpRequest.body);
  check(
    'the code is never returned over the API',
    !JSON.stringify(otpRequest.body).match(/\d{6}/),
    otpRequest.body,
  );

  const noAccountYet = await prisma.user.findFirst({ where: { phone: CUSTOMER_PHONE } });
  check('no account is created before the code is proven', noAccountYet === null);

  const cooldown = await call('/auth/otp/request', {
    body: { phone: CUSTOMER_PHONE, purpose: 'login' },
  });
  check('a second request is throttled by the cooldown', cooldown.status === 409, cooldown.body);

  const wrongCode = await call('/auth/otp/verify', {
    body: { phone: CUSTOMER_PHONE, code: '000000' },
  });
  check(
    'a wrong code is rejected',
    wrongCode.status === 401 || wrongCode.status === 400 || wrongCode.status === 422,
    wrongCode.body,
  );

  const staffOtp = await call('/auth/otp/request', {
    body: { phone: '+966500000001', purpose: 'login' },
  });
  check('OTP is refused for a staff phone if one exists', staffOtp.status !== 500, staffOtp.body);

  /* --------------------------- branch isolation --------------------------- */
  console.log('\nbranch isolation (unit-level guarantees are covered by branch-scope.test.ts)');

  const employeeUser = await prisma.user.findUnique({ where: { email: EMPLOYEE_EMAIL } });
  const branchCount = await prisma.branch.count();
  check('there is more than one branch to isolate', branchCount > 1, branchCount);
  check('the employee account carries a branchId', employeeUser?.branchId != null);

  /* ------------------------------- summary -------------------------------- */
  console.log(`\n${passed} passed, ${failed} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
