# Operations

Two kinds of script live in `apps/api/scripts`, and the difference between them
matters more than anything else in this file.

## Read-only verification — `verify:*`

Every `verify:*` script asserts behaviour against a running API and a real
database. They create their own fixtures under a `harness-…` prefix, assert, and
clean up after themselves. None of them touches a row they did not create, and
none of them is destructive. They are safe to run repeatedly, in any order, on a
development machine.

```
pnpm --filter @jack/api verify:auth            # 35 checks
pnpm --filter @jack/api verify:catalog         # 83
pnpm --filter @jack/api verify:cart            # 78
pnpm --filter @jack/api verify:orders          # 80
pnpm --filter @jack/api verify:payments        # 68
pnpm --filter @jack/api verify:employee        # 43
pnpm --filter @jack/api verify:admin           # 61
pnpm --filter @jack/api verify:admin-settings  # 20
pnpm --filter @jack/api verify:dashboards      # 36  (needs 3001 and 3002 up)
pnpm --filter @jack/api verify:customer-app    # 124
pnpm --filter @jack/api verify:driver          # 91
pnpm --filter @jack/api verify:multi-branch    # 67
pnpm --filter @jack/api verify:races           # 73
pnpm --filter @jack/api verify:e2e             # 104
```

Two things about running them:

- The rate limiter is **120 requests per 60 seconds per IP**, and the window is
  shared by every harness. Run them one at a time, or leave 60 seconds between
  them, or a later harness will report `429` failures that are not regressions.
- `verify:dashboards` needs the Employee (3001) and Admin (3002) dashboards
  actually running, not just built.

## Destructive operations — `ops:*`

An `ops:*` script exists to change rows that a human has decided are wrong.
A mistake here is not a failed assertion, it is a cancelled order. They are
named `ops:` precisely so that they cannot be mistaken for, or swept up with,
the verification commands above.

Every `ops:*` script:

1. **Is a dry run by default.** It prints what it would change and exits 0.
2. **Requires `--execute` plus a `--confirm=<id>` that names that script**, so a
   confirmation copied out of one runbook cannot arm another.
3. **Validates the target database before any mutation** — loopback host, and
   the `jack_market` development database.
4. **Refuses production and anything production-shaped**, which includes a
   non-loopback host even when `NODE_ENV` says `development`.
5. **Prints identifiers only** — order ids, order numbers, statuses, courier
   and branch ids. No customer names, addresses or phone numbers, and never a
   credential or a connection string.

The guards are implemented in `apps/api/scripts/lib/ops-guard.ts` and tested in
`ops-guard.test.ts`, which runs as part of `pnpm verify`.

### `ops:release-stranded`

Cancels orders left stranded inside the driver leg by an aborted `verify:driver`
run, so the courier they hold goes back into the pool. It cancels through the
ordinary staff endpoint, so the state machine, the audit trail, the restock and
the courier release all run as they would for a real cancellation.

Its scope is deliberately narrow: a delivery with a named courier whose order is
in one of the `DRIVER_HELD_STATUSES`. A delivered, cancelled or failed order can
never be reached from it.

```bash
# What would be cancelled. Reads only.
pnpm --filter @jack/api ops:release-stranded

# Cancel it.
pnpm --filter @jack/api ops:release-stranded -- \
  --execute --confirm=release-stranded-drivers
```

## Runbook: destructive data repair outside development

The environment guard is not overridable by a flag. It is lifted only by
`JACK_OPS_DESTRUCTIVE_APPROVAL`, which has to carry the exact token
`RUNBOOK-OPS-DESTRUCTIVE-DATA-REPAIR` — a truthy value is rejected on purpose,
so a variable left exported in a shell profile cannot arm anything.

Setting it is a decision with a procedure attached:

1. Open an incident and record the orders concerned by id. The dry run against a
   read replica produces exactly that list.
2. Get a second engineer to agree, on the incident, that a cancellation is the
   right repair and that the customer impact is understood. A cancellation is
   visible to the customer and restocks inventory.
3. Take a database backup, or confirm the automated one is recent, and note
   which backup in the incident.
4. Run the dry run against the real target first and attach its output.
5. Export the token for that one shell only — never in a profile, a `.env`, or
   CI — and run with `--execute --confirm=…`.
6. Attach the output and close out: statuses after, couriers released, and
   whether anything was left behind.

If any step cannot be completed, the answer is to leave the data alone and fix
it through the product instead: staff can cancel an order from the Employee
dashboard, which is the same endpoint with a human in front of it.

## Never reset the development database

`db:local:reset` and `db:reset` destroy the local data directory and the data in
it. The development database is embedded Postgres living in `apps/api/.pgdata`
(port 5433), not a container, and it holds the only copy of whatever was being
worked on. Apply migrations with:

```bash
pnpm --filter @jack/api db:deploy
```
