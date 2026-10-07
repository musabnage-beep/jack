/**
 * Phase 9 exit criteria: the admin-only API surface, executed against a running
 * API and a real database.
 *
 * Run with the server up:  pnpm --filter @jack/api verify:admin
 *
 * The Admin Dashboard is the only place accounts are created, so what is proved
 * here is mostly about refusal. That an administrator cannot lock themselves or
 * everyone else out of the system. That a credential-minting route is closed to
 * an employee. That the employee/branch pairing holds however a request tries to
 * break it. And that a suspension takes effect on the sessions already open, not
 * at the next token expiry.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.VERIFY_BASE_URL ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = 'admin@jackmarket.sa';
const PASSWORD = 'ChangeMe!2026';
const NEW_PASSWORD = 'HarnessPass!2026';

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
    'x-client': 'server',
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

async function login(email: string, password: string): Promise<Res> {
  return call('/auth/staff/login', { method: 'POST', body: { email, password } });
}

async function loginOrThrow(email: string, password: string): Promise<string> {
  const res = await login(email, password);
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${JSON.stringify(res)}`);
  return (res.body['tokens'] as { accessToken: string }).accessToken;
}

type UserDto = {
  id: string;
  role: string;
  status: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  branchId: string | null;
  branchName: { ar: string } | null;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  createdAt: string;
};

type Page<T> = { items: T[]; total: number; totalPages: number };

type CourierDto = {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  vehicleType: string;
  isActive: boolean;
};

/**
 * Every account this harness mints is prefixed, so a run that died before its
 * cleanup can be swept by the next one.
 *
 * Without this, one crashed run poisons every run after it: the leftover
 * account is a real employee row, and the seeded-employee lookup below happily
 * picks it up and then fails to log in with the seed password.
 */
const HARNESS_EMAIL_PREFIX = 'harness.';

/** Rows this run created, removed at the end however the run ends. */
const created: { userIds: string[]; courierIds: string[] } = { userIds: [], courierIds: [] };

async function sweepPreviousRuns(): Promise<void> {
  const leftovers = await prisma.user.findMany({
    where: { email: { startsWith: HARNESS_EMAIL_PREFIX } },
    select: { id: true },
  });
  if (leftovers.length === 0) return;

  const ids = leftovers.map((row) => row.id);
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(`  (swept ${String(ids.length)} account(s) left by an earlier run)`);
}

/**
 * A create that failed records no id, so the lists are filtered rather than
 * trusted - Prisma refuses an `undefined` inside an `in` array, and a cleanup
 * that throws on the failure path leaves real credentials behind.
 */
async function cleanup(): Promise<void> {
  const courierIds = created.courierIds.filter((id) => typeof id === 'string');
  const userIds = created.userIds.filter((id) => typeof id === 'string');

  if (courierIds.length > 0) {
    await prisma.courier.deleteMany({ where: { id: { in: courierIds } } });
  }
  if (userIds.length > 0) {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

async function main(): Promise<void> {
  console.log(`\nPhase 9 admin API verification against ${BASE}\n`);
  await sweepPreviousRuns();

  const runId = String(Date.now()).slice(-8);
  // A Saudi mobile is +9665 followed by exactly eight digits, so the run marker
  // is trimmed to seven and given a leading operator digit.
  const staffPhone = `+96650${runId.slice(-7)}`;
  const courierPhone = `+96652${runId.slice(-7)}`;
  const adminToken = await loginOrThrow(ADMIN_EMAIL, PASSWORD);

  const branch = await prisma.branch.findFirstOrThrow({ where: { deletedAt: null } });
  const otherBranch = await prisma.branch.findFirstOrThrow({
    where: { id: { not: branch.id }, deletedAt: null },
  });
  // A seeded employee, explicitly: only those know the seed password.
  const employee = await prisma.user.findFirstOrThrow({
    where: {
      role: 'employee',
      branchId: branch.id,
      deletedAt: null,
      NOT: { email: { startsWith: HARNESS_EMAIL_PREFIX } },
    },
  });
  const employeeToken = await loginOrThrow(employee.email ?? '', PASSWORD);

  /* ------------------------------ authority ------------------------------ */

  console.log('\nWho may administer accounts');

  const employeeReads = await call('/users', { token: employeeToken });
  check('an employee cannot read the roster', employeeReads.status === 403, employeeReads.status);

  const employeeCreates = await call('/users', {
    token: employeeToken,
    method: 'POST',
    body: {
      role: 'admin',
      fullName: 'Self Promotion',
      email: `promo${runId}@jackmarket.sa`,
      password: NEW_PASSWORD,
    },
  });
  check(
    'an employee cannot mint themselves an admin credential',
    employeeCreates.status === 403,
    employeeCreates.status,
  );

  const anonymous = await call('/users');
  check('the roster is not public', anonymous.status === 401, anonymous.status);

  /* ------------------------------- reading ------------------------------- */

  console.log('\nReading accounts');

  const listRes = await call('/users?limit=5', { token: adminToken });
  check('an admin lists accounts', listRes.status === 200, listRes.body);
  const list = listRes.body as unknown as Page<UserDto>;

  check(
    'no password hash is ever serialised',
    !JSON.stringify(list).includes('passwordHash') && !JSON.stringify(list).includes('$argon2'),
    Object.keys(list.items[0] ?? {}),
  );

  const employeesRes = await call('/users?role=employee&limit=100', { token: adminToken });
  const employees = employeesRes.body as unknown as Page<UserDto>;
  check(
    'the Employees screen is the roster filtered by role',
    employees.items.length > 0 && employees.items.every((user) => user.role === 'employee'),
    employees.items.map((user) => user.role),
  );
  check(
    'an employee row names its branch, not just its uuid',
    employees.items.every((user) => user.branchId !== null && user.branchName !== null),
    employees.items.map((user) => user.branchName),
  );

  const customersRes = await call('/users?role=customer&limit=5', { token: adminToken });
  const customers = customersRes.body as unknown as Page<UserDto>;
  check(
    'the Users screen shows customers, who have no branch',
    customers.items.every((user) => user.role === 'customer' && user.branchId === null),
    customers.items.map((user) => user.role),
  );

  const branchFiltered = await call(`/users?branchId=${branch.id}&role=employee`, {
    token: adminToken,
  });
  check(
    'the roster filters by branch',
    (branchFiltered.body as unknown as Page<UserDto>).items.every(
      (user) => user.branchId === branch.id,
    ),
    branch.id,
  );

  const searched = await call(`/users?search=${encodeURIComponent(employee.fullName)}`, {
    token: adminToken,
  });
  check(
    'search finds an account by name',
    (searched.body as unknown as Page<UserDto>).items.some((user) => user.id === employee.id),
    employee.fullName,
  );

  const missing = await call(`/users/${randomUUID()}`, { token: adminToken });
  check('an unknown id is a 404', missing.status === 404, missing.status);

  /* ------------------------------- creating ------------------------------ */

  console.log('\nCreating staff');

  const staffEmail = `harness.employee.${runId}@jackmarket.sa`;

  const noBranch = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Branchless Employee',
      email: staffEmail,
      password: NEW_PASSWORD,
    },
  });
  check(
    'an employee without a branch is refused - branch isolation depends on it',
    noBranch.status === 422,
    noBranch.body,
  );

  const boundAdmin = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'admin',
      fullName: 'Bound Admin',
      email: staffEmail,
      password: NEW_PASSWORD,
      branchId: branch.id,
    },
  });
  check(
    'an admin scoped to a branch is refused - nothing would enforce it',
    boundAdmin.status === 422,
    boundAdmin.body,
  );

  const weakPassword = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Weak Password',
      email: staffEmail,
      password: 'password',
      branchId: branch.id,
    },
  });
  check('the staff password policy is enforced', weakPassword.status === 422, weakPassword.status);

  const asCustomer = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'customer',
      fullName: 'Invented Customer',
      email: staffEmail,
      password: NEW_PASSWORD,
    },
  });
  check(
    'a customer cannot be conjured by an admin - nobody proved they hold the phone',
    asCustomer.status === 422,
    asCustomer.status,
  );

  const unknownBranch = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Ghost Branch',
      email: staffEmail,
      password: NEW_PASSWORD,
      branchId: randomUUID(),
    },
  });
  check(
    'a branch that does not exist is a 404',
    unknownBranch.status === 404,
    unknownBranch.status,
  );

  const createdRes = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Harness Employee',
      email: staffEmail,
      password: NEW_PASSWORD,
      branchId: branch.id,
      phone: staffPhone,
    },
  });
  check('an admin creates an employee', createdRes.status === 201, createdRes.body);
  const staff = createdRes.body as unknown as UserDto;
  if (createdRes.status !== 201) {
    throw new Error(
      `Cannot verify account administration without an account: ${JSON.stringify(createdRes.body)}`,
    );
  }
  created.userIds.push(staff.id);

  check(
    'the new account is active, scoped and named',
    staff.status === 'active' && staff.branchId === branch.id && staff.branchName !== null,
    staff,
  );
  check('the response carries no password material', !JSON.stringify(staff).includes('assword'), {
    keys: Object.keys(staff),
  });

  const duplicate = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Duplicate Email',
      email: staffEmail,
      password: NEW_PASSWORD,
      branchId: branch.id,
    },
  });
  check(
    'a duplicate email is a conflict naming the field, not a 500',
    duplicate.status === 409 && duplicate.body['code'] === 'EMAIL_ALREADY_REGISTERED',
    duplicate.body,
  );

  // The credential must actually work, and carry the branch it was given.
  const staffLogin = await login(staffEmail, NEW_PASSWORD);
  check('the new employee can sign in', staffLogin.status === 200, staffLogin.status);
  check(
    'and their token carries the branch they were scoped to',
    (staffLogin.body['user'] as { branchId: string }).branchId === branch.id,
    staffLogin.body['user'],
  );
  const staffToken = (staffLogin.body['tokens'] as { accessToken: string }).accessToken;

  /* ------------------------------- editing ------------------------------- */

  console.log('\nEditing accounts');

  const empty = await call(`/users/${staff.id}`, { token: adminToken, method: 'PATCH', body: {} });
  check('an edit that changes nothing is refused', empty.status === 422, empty.status);

  const renamed = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { fullName: 'Renamed Employee' },
  });
  check(
    'a name can be corrected',
    renamed.status === 200 && (renamed.body as unknown as UserDto).fullName === 'Renamed Employee',
    renamed.body,
  );

  const moved = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { branchId: otherBranch.id },
  });
  check(
    'an employee can be moved between branches',
    moved.status === 200 && (moved.body as unknown as UserDto).branchId === otherBranch.id,
    moved.body,
  );

  const strandedByRole = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { role: 'admin' },
  });
  check(
    'promoting an employee without clearing their branch is refused',
    strandedByRole.status === 422 &&
      (strandedByRole.body['details'] as Record<string, string[]>).branchId !== undefined,
    strandedByRole.body,
  );

  const strandedByBranch = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { branchId: null },
  });
  check(
    'and stripping an employee of their branch is refused too',
    strandedByBranch.status === 422 &&
      (strandedByBranch.body['details'] as Record<string, string[]>).branchId !== undefined,
    strandedByBranch.body,
  );

  const promoted = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { role: 'admin', branchId: null },
  });
  check(
    'the role and branch may move together, because that state is coherent',
    promoted.status === 200 &&
      (promoted.body as unknown as UserDto).role === 'admin' &&
      (promoted.body as unknown as UserDto).branchId === null,
    promoted.body,
  );

  const demoted = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { role: 'employee', branchId: branch.id },
  });
  check('and back again', demoted.status === 200, demoted.body);

  const customer = customers.items[0];
  if (customer !== undefined) {
    const customerRole = await call(`/users/${customer.id}`, {
      token: adminToken,
      method: 'PATCH',
      body: { role: 'employee', branchId: branch.id },
    });
    check(
      'a customer cannot be handed a staff role - they have no password to sign in with',
      customerRole.status === 409 && customerRole.body['code'] === 'CUSTOMER_NOT_ADMINISTRABLE',
      customerRole.body,
    );
  }

  /* ---------------------------- self-protection --------------------------- */

  console.log('\nAn admin cannot lock themselves out');

  const me = await call('/auth/me', { token: adminToken });
  const myId = (me.body as { id: string }).id;

  const selfSuspend = await call(`/users/${myId}`, {
    token: adminToken,
    method: 'PATCH',
    body: { status: 'suspended' },
  });
  // Every refusal below carries a code, not just English prose: the dashboard
  // has to tell "you may not do this to yourself" from "the form is wrong".
  check(
    'suspending your own account is refused',
    selfSuspend.status === 409 && selfSuspend.body['code'] === 'SELF_ADMINISTRATION_REFUSED',
    selfSuspend.body,
  );

  const selfDemote = await call(`/users/${myId}`, {
    token: adminToken,
    method: 'PATCH',
    body: { role: 'employee', branchId: branch.id },
  });
  check(
    'changing your own role is refused',
    selfDemote.status === 409 && selfDemote.body['code'] === 'SELF_ADMINISTRATION_REFUSED',
    selfDemote.body,
  );

  const selfDelete = await call(`/users/${myId}`, { token: adminToken, method: 'DELETE' });
  check(
    'deleting your own account is refused',
    selfDelete.status === 409 && selfDelete.body['code'] === 'SELF_ADMINISTRATION_REFUSED',
    selfDelete.body,
  );

  const adminCount = await prisma.user.count({
    where: { role: 'admin', status: 'active', deletedAt: null },
  });
  check(
    'the seeded system has exactly one active admin, so the guard above is the only one holding',
    adminCount === 1,
    adminCount,
  );

  // With a second admin present the last-admin guard must step aside, or an
  // administrator could never be replaced.
  const secondAdmin = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'admin',
      fullName: 'Second Admin',
      email: `harness.admin.${runId}@jackmarket.sa`,
      password: NEW_PASSWORD,
    },
  });
  check('a second admin can be appointed', secondAdmin.status === 201, secondAdmin.body);
  const second = secondAdmin.body as unknown as UserDto;
  created.userIds.push(second.id);

  const demoteSecond = await call(`/users/${second.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { role: 'employee', branchId: branch.id },
  });
  check(
    'a non-last admin can be demoted once a replacement exists',
    demoteSecond.status === 200,
    demoteSecond.body,
  );

  /* -------------------------- suspension and reset ------------------------ */

  console.log('\nSuspension, reset and deletion');

  const suspended = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { status: 'suspended' },
  });
  check('an account can be suspended', suspended.status === 200, suspended.body);

  // The important half: the session that was already open must stop working.
  const afterSuspend = await call('/auth/me', { token: staffToken });
  check(
    'a suspension ends the sessions already open, not at the next token expiry',
    afterSuspend.status === 401 || afterSuspend.status === 403,
    afterSuspend.status,
  );

  const suspendedLogin = await login(staffEmail, NEW_PASSWORD);
  check(
    'and a suspended account cannot sign back in',
    suspendedLogin.status === 401 || suspendedLogin.status === 403,
    suspendedLogin.status,
  );

  const reactivated = await call(`/users/${staff.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { status: 'active' },
  });
  check('and can be reinstated', reactivated.status === 200, reactivated.body);

  const weakReset = await call(`/users/${staff.id}/password`, {
    token: adminToken,
    method: 'POST',
    body: { newPassword: 'short' },
  });
  check('a reset obeys the same password policy', weakReset.status === 422, weakReset.status);

  const reLogin = await loginOrThrow(staffEmail, NEW_PASSWORD);
  const resetPassword = 'ResetByAdmin!2026';
  const reset = await call(`/users/${staff.id}/password`, {
    token: adminToken,
    method: 'POST',
    body: { newPassword: resetPassword },
  });
  check('an admin resets a password without knowing the old one', reset.status === 204, reset.body);

  const oldPassword = await login(staffEmail, NEW_PASSWORD);
  check('the old password stops working', oldPassword.status === 401, oldPassword.status);

  const newPassword = await login(staffEmail, resetPassword);
  check('the new one works', newPassword.status === 200, newPassword.status);

  const afterReset = await call('/auth/me', { token: reLogin });
  check(
    'and every session open at the time was ended',
    afterReset.status === 401,
    afterReset.status,
  );

  const customerReset = customers.items[0];
  if (customerReset !== undefined) {
    const noPassword = await call(`/users/${customerReset.id}/password`, {
      token: adminToken,
      method: 'POST',
      body: { newPassword: resetPassword },
    });
    check(
      'a customer has no password to reset - they sign in with a code',
      noPassword.status === 409 && noPassword.body['code'] === 'CUSTOMER_NOT_ADMINISTRABLE',
      noPassword.body,
    );
  }

  const removed = await call(`/users/${staff.id}`, { token: adminToken, method: 'DELETE' });
  check('an account can be deactivated', removed.status === 204, removed.body);

  const gone = await call(`/users/${staff.id}`, { token: adminToken });
  check('and then reads as gone', gone.status === 404, gone.status);

  const softDeleted = await prisma.user.findUnique({ where: { id: staff.id } });
  check(
    'but the row survives, because orders point at it',
    softDeleted !== null && softDeleted.deletedAt !== null && softDeleted.status === 'deleted',
    { deletedAt: softDeleted?.deletedAt, status: softDeleted?.status },
  );
  check(
    'and the email and phone are released, so the person can be re-registered',
    softDeleted?.phone === null && softDeleted?.email !== staffEmail,
    { phone: softDeleted?.phone, email: softDeleted?.email },
  );

  const reuse = await call('/users', {
    token: adminToken,
    method: 'POST',
    body: {
      role: 'employee',
      fullName: 'Rehired',
      email: staffEmail,
      password: NEW_PASSWORD,
      branchId: branch.id,
    },
  });
  check('so the same address can be used again', reuse.status === 201, reuse.body);
  if (reuse.status === 201) created.userIds.push((reuse.body as unknown as UserDto).id);

  /* ------------------------------- couriers ------------------------------- */

  console.log('\nCouriers: branch reference data the admin owns');

  const employeeCreatesCourier = await call('/couriers', {
    token: employeeToken,
    method: 'POST',
    body: { branchId: branch.id, name: 'Employee Added', phone: courierPhone },
  });
  check(
    'an employee cannot add a courier - the dashboard tells them to ask an admin',
    employeeCreatesCourier.status === 403,
    employeeCreatesCourier.status,
  );

  const courierRes = await call('/couriers', {
    token: adminToken,
    method: 'POST',
    body: {
      branchId: branch.id,
      name: 'Harness Courier',
      phone: courierPhone,
      vehicleType: 'car',
      plateNumber: 'ABC 1234',
    },
  });
  check('an admin adds a courier', courierRes.status === 201, courierRes.body);
  const courier = courierRes.body as unknown as CourierDto;
  created.courierIds.push(courier.id);

  check(
    'the courier is recorded against the branch that will dispatch them',
    courier.branchId === branch.id && courier.vehicleType === 'car' && courier.isActive,
    courier,
  );

  const duplicateCourier = await call('/couriers', {
    token: adminToken,
    method: 'POST',
    body: { branchId: branch.id, name: 'Same Number', phone: courierPhone },
  });
  check(
    'one number, one courier per branch',
    duplicateCourier.status === 409,
    duplicateCourier.body,
  );

  const visible = await call('/couriers', { token: employeeToken });
  check(
    'and the branch employee can now dispatch to them',
    visible.status === 200 &&
      (visible.body['items'] as CourierDto[]).some((row) => row.id === courier.id),
    visible.status,
  );

  const renamedCourier = await call(`/couriers/${courier.id}`, {
    token: adminToken,
    method: 'PATCH',
    body: { name: 'Renamed Courier', isActive: false },
  });
  check(
    'a courier can be edited and stood down',
    renamedCourier.status === 200,
    renamedCourier.body,
  );

  const activeOnly = await call('/couriers', { token: employeeToken });
  check(
    'a stood-down courier drops out of the dispatch list',
    !(activeOnly.body['items'] as CourierDto[]).some((row) => row.id === courier.id),
    (activeOnly.body['items'] as CourierDto[]).map((row) => row.id),
  );

  const foreignEmployeeSees = await call(`/couriers?branchId=${otherBranch.id}`, {
    token: employeeToken,
  });
  check(
    'an employee cannot list another branch\u2019s couriers',
    foreignEmployeeSees.status === 403,
    foreignEmployeeSees.status,
  );

  const retired = await call(`/couriers/${courier.id}`, { token: adminToken, method: 'DELETE' });
  check('a courier can be retired', retired.status === 204, retired.body);

  const retiredRow = await prisma.courier.findUnique({ where: { id: courier.id } });
  check(
    'as a soft delete, because past deliveries name them',
    retiredRow !== null && retiredRow.deletedAt !== null,
    retiredRow?.deletedAt,
  );

  await cleanup();

  console.log(`\n${String(passed)} passed, ${String(failed)} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error(error);
  // The accounts this run minted are real credentials; leaving them behind
  // would be worse than the failure that got us here.
  try {
    await cleanup();
    console.error('Harness accounts removed.');
  } catch (cleanupError: unknown) {
    console.error('Could not remove harness accounts:', cleanupError);
  }
  await prisma.$disconnect();
  process.exit(1);
});
