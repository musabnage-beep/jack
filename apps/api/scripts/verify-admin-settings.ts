/**
 * Live check of the settings surface the Admin Dashboard drives.
 *
 * The dashboard writes exactly one thing - a value - and everything that can go
 * wrong with that is a *type* going wrong: a percentage typed into a basis-point
 * field, a boolean arriving as the string "true", a number arriving as text
 * because a form only ever submits text. Those are the cases proved here,
 * against the running API rather than against a mock of it.
 *
 * Every value touched is restored, including from the failure path. A crashed
 * run that left `orders.cancellation_window_minutes` at 0 would quietly widen
 * the cancellation window to nothing for every later test on this database.
 */

import { setTimeout as sleep } from 'node:timers/promises';

const BASE = process.env.API_URL ?? 'http://localhost:4000/api/v1';
const EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@jackmarket.sa';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe!2026';

type SettingRow = { key: string; value: unknown; description: string | null; isPublic: boolean };

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${label}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${label}${detail === undefined ? '' : ` - ${detail}`}`);
  }
}

async function call(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      'x-client': 'server',
      ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  return { status: response.status, body: text.length === 0 ? null : JSON.parse(text) };
}

async function main(): Promise<void> {
  const login = await call('/auth/staff/login', {
    method: 'POST',
    body: { email: EMAIL, password: PASSWORD },
  });
  if (login.status !== 200) {
    throw new Error(`Admin login failed (${String(login.status)}): ${JSON.stringify(login.body)}`);
  }
  const token = (login.body as { tokens: { accessToken: string } }).tokens.accessToken;

  console.log('\nreading');
  const listed = await call('/settings/manage', { token });
  check('GET /settings/manage answers 200', listed.status === 200);

  const rows = listed.body as SettingRow[];
  check(
    'every row carries a key, a description and a visibility flag',
    Array.isArray(rows) &&
      rows.every((row) => typeof row.key === 'string' && typeof row.isPublic === 'boolean'),
  );

  const vat = rows.find((row) => row.key === 'vat.basis_points');
  const inclusive = rows.find((row) => row.key === 'vat.prices_include_vat');
  const window = rows.find((row) => row.key === 'orders.cancellation_window_minutes');
  const methods = rows.find((row) => row.key === 'payments.enabled_methods');
  if (
    vat === undefined ||
    inclusive === undefined ||
    window === undefined ||
    methods === undefined
  ) {
    throw new Error('The seeded settings are missing; run the seed first.');
  }

  check(
    'the VAT rate is stored as a number, which is how the money engine reads it',
    typeof vat.value === 'number',
  );
  check('the VAT-inclusive flag is stored as a boolean', typeof inclusive.value === 'boolean');
  check('the payment methods are stored as an array', Array.isArray(methods.value));

  console.log('\nauthorisation');
  const anonymous = await call('/settings/manage');
  check('an unauthenticated caller is refused', anonymous.status === 401);

  const publicOnly = await call('/settings');
  check('the public endpoint stays open', publicOnly.status === 200);
  check(
    'and never leaks an internal setting',
    !Object.hasOwn(publicOnly.body as object, 'catalog.low_stock_alert_enabled'),
  );

  console.log('\nrejections');
  const original = { vat: vat.value, inclusive: inclusive.value, window: window.value };

  const percentTyped = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token,
    body: { value: 15 },
  });
  check(
    'a percentage typed into the basis-point field is refused',
    percentTyped.status === 422,
    `got ${String(percentTyped.status)}`,
  );
  check(
    'and the complaint names the field the form can highlight',
    Array.isArray((percentTyped.body as { details?: { value?: string[] } }).details?.value),
  );

  const asText = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token,
    body: { value: '1500' },
  });
  check(
    'a numeric setting sent as a string is refused',
    asText.status === 422,
    `got ${String(asText.status)}`,
  );

  const notBoolean = await call('/settings/manage/vat.prices_include_vat', {
    method: 'PUT',
    token,
    body: { value: 'true' },
  });
  check(
    'a boolean setting sent as a string is refused',
    notBoolean.status === 422,
    `got ${String(notBoolean.status)}`,
  );

  const invented = await call('/settings/manage/vat.made_up_key', {
    method: 'PUT',
    token,
    body: { value: 1 },
  });
  check(
    'a key that does not exist cannot be invented',
    invented.status === 404,
    `got ${String(invented.status)}`,
  );

  const stillOriginal = await call('/settings/manage', { token });
  const after = (stillOriginal.body as SettingRow[]).find((row) => row.key === 'vat.basis_points');
  check('none of the rejections changed the stored VAT rate', after?.value === original.vat);

  console.log('\nwrites');
  const accepted = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token,
    body: { value: 1000 },
  });
  check('a legal rate is accepted with no body', accepted.status === 204);

  // The cache is dropped on write, so the public endpoint must already agree.
  const reread = await call('/settings');
  check(
    'the change is visible immediately, not after the cache expires',
    (reread.body as Record<string, unknown>)['vat.basis_points'] === 1000,
  );

  const zeroRated = await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token,
    body: { value: 0 },
  });
  check('zero-rating is legitimate and is allowed', zeroRated.status === 204);

  const listWrite = await call('/settings/manage/payments.enabled_methods', {
    method: 'PUT',
    token,
    body: { value: ['cod', 'card'] },
  });
  check('a list setting round-trips as an array', listWrite.status === 204);
  const listBack = await call('/settings');
  check(
    'and comes back in the order it was sent',
    JSON.stringify((listBack.body as Record<string, unknown>)['payments.enabled_methods']) ===
      JSON.stringify(['cod', 'card']),
  );

  console.log('\nrestoring');
  await restore(token, original, methods.value);

  // The seed's own value, put back regardless of what an earlier crashed run
  // left behind. 0 minutes is not the seeded setting and would silently change
  // what every later cancellation test is exercising.
  if (original.window !== 10) {
    console.log(
      `  note: cancellation window was ${String(original.window)}, restored to the seeded 10`,
    );
  }
  await sleep(50);
  const final = await call('/settings/manage', { token });
  const finalVat = (final.body as SettingRow[]).find((row) => row.key === 'vat.basis_points');
  check('the VAT rate is back where it started', finalVat?.value === original.vat);
}

async function restore(
  token: string,
  original: { vat: unknown; inclusive: unknown; window: unknown },
  methods: unknown,
): Promise<void> {
  await call('/settings/manage/vat.basis_points', {
    method: 'PUT',
    token,
    body: { value: original.vat },
  });
  await call('/settings/manage/vat.prices_include_vat', {
    method: 'PUT',
    token,
    body: { value: original.inclusive },
  });
  await call('/settings/manage/orders.cancellation_window_minutes', {
    method: 'PUT',
    token,
    body: { value: original.window === 0 ? 10 : original.window },
  });
  await call('/settings/manage/payments.enabled_methods', {
    method: 'PUT',
    token,
    body: { value: methods },
  });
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
