/**
 * Hands any driver stranded by an abandoned verification run back to the pool.
 *
 * `verify-driver` places a real order and dispatches it to the seeded courier.
 * If the run then fails partway - a stale assertion, a 429, a killed terminal -
 * the order is left sitting in `courier_assigned` and the courier is left
 * `busy`. The next run cannot assign them anything (`DRIVER_UNAVAILABLE`) and
 * cannot end their shift either (`DRIVER_ON_ACTIVE_DELIVERY`), so one failed
 * run poisons every run after it until somebody clears the order by hand.
 *
 * Both of those refusals are the server behaving correctly - a driver carrying
 * an order may not vanish, and may not be handed a second one - which is why
 * the fix belongs here and not in the rules.
 *
 * Every order is cancelled through the ordinary staff endpoint rather than by
 * writing to the database, so the state machine, the audit trail and the
 * courier release all run exactly as they would for a real cancellation.
 *
 * THIS SCRIPT CANCELS ORDERS. It is not a verification command and is
 * deliberately not named like one. Nothing is cancelled unless it is asked for
 * twice:
 *
 *     pnpm --filter @jack/api ops:release-stranded             # dry run, the default
 *     pnpm --filter @jack/api ops:release-stranded -- \
 *       --execute --confirm=release-stranded-drivers           # actually cancels
 *
 * The dry run reads only. It prints the number and the identifiers of the
 * orders it would cancel - no customer names, addresses or phone numbers, and
 * no credentials - so the list can be pasted into a ticket.
 *
 * Production, and any database that is not the local development one, is
 * refused. See `scripts/lib/ops-guard.ts` and `docs/OPERATIONS.md` for the one
 * documented way past that refusal.
 */
// Loaded explicitly rather than left to Prisma's own env handling, because the
// environment guard below reads `DATABASE_URL` and has to see the same value
// the client will connect with - a guard that silently assesses an empty
// environment would be worse than no guard at all.
import 'dotenv/config';

import { PrismaClient } from '@prisma/client';
import { STRANDED_DELIVERY_SCOPE, assessTarget, parseOpsArgs } from './lib/ops-guard';

const BASE = process.env['VERIFY_BASE_URL'] ?? 'http://localhost:4000/api/v1';
const PASSWORD = process.env['SEED_EMPLOYEE_PASSWORD'] ?? 'ChangeMe!2026';

/**
 * The confirmation names this operation, so a `--confirm` copied out of another
 * runbook does not arm this one.
 */
const CONFIRMATION = 'release-stranded-drivers';

const prisma = new PrismaClient();

async function call(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function main(): Promise<void> {
  const args = parseOpsArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(
      `${args.error}\nUsage: ops:release-stranded [--execute --confirm=${CONFIRMATION}]`,
    );
    process.exitCode = 1;
    return;
  }

  const target = assessTarget(process.env);

  // The verdict is printed before anything else, in both modes, because the
  // first thing to establish is which database is about to be read.
  console.log(`Target database: ${target.description}`);
  console.log(args.execute ? 'Mode: EXECUTE (orders will be cancelled)' : 'Mode: dry run');

  if (args.execute && !target.allowed) {
    console.error(
      `\nRefusing to cancel anything: ${target.reason}.\n` +
        'This script may only mutate the local development database. If an ' +
        'incident genuinely requires it elsewhere, follow the destructive data ' +
        'repair runbook in docs/OPERATIONS.md - it is the only thing that lifts ' +
        'this refusal, and it is deliberately not a flag.',
    );
    process.exitCode = 1;
    return;
  }

  if (args.execute && args.confirmation !== CONFIRMATION) {
    console.error(
      `\nRefusing to cancel anything: --execute requires --confirm=${CONFIRMATION}.\n` +
        'Run without --execute first and check the list of affected orders.',
    );
    process.exitCode = 1;
    return;
  }

  const stranded = await prisma.delivery.findMany({
    where: STRANDED_DELIVERY_SCOPE,
    select: {
      orderId: true,
      courierId: true,
      order: { select: { orderNumber: true, status: true, branchId: true } },
    },
  });

  if (stranded.length === 0) {
    console.log('\nNo stranded deliveries. Nothing to release.');
    return;
  }

  // Identifiers only. These lines end up in tickets and terminal scrollback, so
  // they carry nothing about the customer and nothing about the courier beyond
  // the id needed to look them up.
  console.log(
    `\n${String(stranded.length)} stranded deliver${stranded.length === 1 ? 'y' : 'ies'}:`,
  );
  for (const row of stranded) {
    console.log(
      `  order ${row.orderId} (${row.order.orderNumber}, ${row.order.status})` +
        ` courier ${row.courierId ?? 'none'} branch ${row.order.branchId}`,
    );
  }

  if (!args.execute) {
    console.log(
      `\nDry run: nothing was changed.\n` +
        `To cancel the ${String(stranded.length)} order(s) above:\n` +
        `  pnpm --filter @jack/api ops:release-stranded -- --execute --confirm=${CONFIRMATION}`,
    );
    return;
  }

  // One login per branch, because cancelling is branch-scoped and these orders
  // may well have come from different runs against different branches.
  const tokens = new Map<string, string>();
  async function tokenFor(branchId: string): Promise<string | null> {
    const cached = tokens.get(branchId);
    if (cached !== undefined) return cached;

    const manager = await prisma.user.findFirst({
      where: { branchId, role: { in: ['branch_manager', 'employee'] }, deletedAt: null },
      select: { email: true },
    });
    if (manager?.email == null) return null;

    const login = await call('/auth/staff/login', {
      method: 'POST',
      body: { email: manager.email, password: PASSWORD },
    });
    const accessToken = (login.body['tokens'] as { accessToken?: string } | undefined)?.accessToken;
    if (accessToken === undefined) return null;

    tokens.set(branchId, accessToken);
    return accessToken;
  }

  console.log('\nCancelling:');
  for (const row of stranded) {
    const token = await tokenFor(row.order.branchId);
    if (token === null) {
      console.error(
        `  no staff login for branch ${row.order.branchId}; left ${row.order.orderNumber}`,
      );
      continue;
    }

    const res = await call(`/orders/manage/${row.orderId}/actions`, {
      method: 'POST',
      token,
      body: {
        action: 'cancel',
        reason: 'Released by release-stranded-drivers after an aborted run',
      },
    });
    // The outcome in one word: the order's new status when the cancellation took,
    // the refusal code when it did not. Both are strings on the wire, but the body
    // is typed loosely enough that anything else would stringify to [object Object].
    const outcome = res.body['status'] ?? res.body['code'];
    console.log(
      `  ${row.order.orderNumber} (${row.order.status}) -> ${String(res.status)} ${typeof outcome === 'string' ? outcome : ''}`,
    );
  }

  const busy = await prisma.courier.findMany({
    where: { availability: 'busy' },
    select: { id: true },
  });
  console.log(
    busy.length === 0
      ? 'Every driver is back in the pool.'
      : `Still busy: ${busy.map((c) => c.id).join(', ')}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
