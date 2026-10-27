/**
 * Guards shared by the operational scripts that *change* data.
 *
 * The verification harnesses in `scripts/` only read, assert and clean up after
 * themselves, so they are safe to run in a loop against a development box. The
 * operational scripts are the opposite: they exist to mutate rows that a human
 * decided are wrong. A mistake there is not a failed assertion, it is a
 * cancelled order.
 *
 * So anything destructive asks three questions before it writes, and the
 * answers live here where they can be tested without a database:
 *
 *   1. Did the operator *ask* for a mutation? Absent an explicit `--execute`,
 *      every script in this family reports what it would do and stops.
 *   2. Did they confirm the specific script? `--confirm=<id>` has to name the
 *      operation, so a confirmation copied from one runbook cannot unlock
 *      another one.
 *   3. Is this the database they think it is? A loopback host and the expected
 *      database name are what separates "my dev box" from everything else.
 *
 * Production, and anything that looks like production, is refused outright. The
 * single way past that is `JACK_OPS_DESTRUCTIVE_APPROVAL`, which has to carry
 * the runbook identifier rather than a truthy value - a stray `=1` exported in
 * a shell profile must not be enough to arm a destructive script.
 */

import { DRIVER_HELD_STATUSES, type OrderStatus } from '@jack/contracts';

/**
 * Which deliveries the release script is allowed to touch.
 *
 * This is as much a guard as the environment checks are: the blast radius of
 * the script is whatever this matches. It is kept here, next to them and away
 * from the loop that does the cancelling, so that widening it is a deliberate
 * edit to a file whose tests say what the scope is for.
 *
 * A delivery qualifies only when both halves of the stranding are true - a
 * named courier, and an order still inside the driver leg. An order that has
 * been delivered, cancelled or has failed is never in `DRIVER_HELD_STATUSES`,
 * so no terminal order can be reached from here.
 */
// Not `as const`: Prisma's generated `where` types take mutable arrays, and a
// readonly one is rejected at the call site.
export const STRANDED_DELIVERY_SCOPE: {
  courierId: { not: null };
  order: { status: { in: OrderStatus[] } };
} = {
  courierId: { not: null },
  order: { status: { in: [...DRIVER_HELD_STATUSES] } },
};

/** The statuses `STRANDED_DELIVERY_SCOPE` will match, for assertions. */
export const STRANDED_ORDER_STATUSES: readonly OrderStatus[] = DRIVER_HELD_STATUSES;

/** Hosts that can only be the machine running the script. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** The development database created by `scripts/local-db.ts`. */
const EXPECTED_DATABASE = 'jack_market';

/**
 * The value `JACK_OPS_DESTRUCTIVE_APPROVAL` must carry to arm a destructive
 * script outside development. It names the runbook on purpose: the point is
 * that an operator has read a procedure, not that a variable is set.
 */
export const DESTRUCTIVE_APPROVAL_TOKEN = 'RUNBOOK-OPS-DESTRUCTIVE-DATA-REPAIR';

export type OpsArgs =
  { ok: true; execute: boolean; confirmation: string | null } | { ok: false; error: string };

/**
 * Reads the argument list. Unknown flags are an error rather than something to
 * ignore: `--exec` or `--force` silently meaning "dry run" is exactly the
 * misunderstanding that ends with a surprised operator.
 */
export function parseOpsArgs(argv: readonly string[]): OpsArgs {
  let execute = false;
  let confirmation: string | null = null;

  for (const arg of argv) {
    if (arg === '--execute') {
      execute = true;
      continue;
    }
    if (arg === '--dry-run') {
      // Accepted so a cautious operator can be explicit about the default.
      continue;
    }
    if (arg.startsWith('--confirm=')) {
      confirmation = arg.slice('--confirm='.length);
      continue;
    }
    return { ok: false, error: `unrecognised argument: ${arg}` };
  }

  return { ok: true, execute, confirmation };
}

export type TargetVerdict =
  { allowed: true; description: string } | { allowed: false; description: string; reason: string };

export type OpsEnv = {
  NODE_ENV?: string | undefined;
  DATABASE_URL?: string | undefined;
  JACK_OPS_DESTRUCTIVE_APPROVAL?: string | undefined;
};

/**
 * Decides whether this environment may be mutated, and describes the target in
 * a form that is safe to print - host, port and database name, never the
 * credentials that precede them in the URL.
 */
export function assessTarget(env: OpsEnv): TargetVerdict {
  const url = env.DATABASE_URL;
  if (url === undefined || url.trim() === '') {
    return { allowed: false, description: 'unknown', reason: 'DATABASE_URL is not set' };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      allowed: false,
      description: 'unparseable',
      reason: 'DATABASE_URL is not a valid URL',
    };
  }

  const host = parsed.hostname;
  const port = parsed.port === '' ? '5432' : parsed.port;
  const database = parsed.pathname.replace(/^\//, '');
  const description = `${host}:${port}/${database}`;

  const nodeEnv = env.NODE_ENV ?? 'development';
  const approved = env.JACK_OPS_DESTRUCTIVE_APPROVAL === DESTRUCTIVE_APPROVAL_TOKEN;

  // Every refusal below is overridable only by the runbook token, and the
  // messages say so, because an operator who hits one of these needs to know
  // whether they are looking at a typo or at a genuine production target.
  const refuse = (reason: string): TargetVerdict =>
    approved ? { allowed: true, description } : { allowed: false, description, reason };

  if (nodeEnv === 'production') {
    return refuse('NODE_ENV is production');
  }
  if (!LOOPBACK_HOSTS.has(host)) {
    return refuse(`database host ${host} is not loopback, so this is a shared database`);
  }
  if (database !== EXPECTED_DATABASE) {
    return refuse(`database ${database} is not the development database ${EXPECTED_DATABASE}`);
  }

  return { allowed: true, description };
}
