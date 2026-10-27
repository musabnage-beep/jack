# Jack Market — Part 11: Full-System QA & Production Readiness

Date: 2026-10-14
Scope: the whole platform — API, two dashboards, two Flutter apps, shared contracts.
Method: static review plus live execution against a running API and a real PostgreSQL
database. No feature work was done in this phase; two defects were found and fixed,
and everything else recorded here is verification.

---

## Verdict

**Not production-ready — one blocker remains, and it is a gap in testing rather than a
known fault.**

Every automated gate is green: 963 live end-to-end checks, 361 API unit tests, 621
Flutter tests, five production builds. Two CRITICAL defects were found during this
phase and both are fixed and regression-tested. No failing test is being waved
through.

What stops a production sign-off is the **DRIVER BACKGROUND** section of the brief.
It asks for behaviour on a real Android device — screen locked, app backgrounded,
Google Maps in the foreground, GPS switched off mid-delivery, location permission
revoked, battery optimisation killing the isolate, network lost and recovered. No
physical Android device was available, and none of that is honestly testable in an
emulator or a widget test, because the thing under test _is_ the OS's process and
power management. It is marked unverified below, not passed. The same applies to the
real-world cases in the NETWORK section beyond what the widget tests simulate.

Recommendation: ship to a staged rollout only after a one-day manual pass on a real
device against the checklist in [Unverified](#unverified).

---

## Defects found and fixed

### CRITICAL 1 — reassigning a driver returned 500 and rolled the whole transaction back

`order_status_events_actually_changes` was written before the driver leg existed, when
every transition moved the order to a new status, so a self-transition could only be
noise. `reassign_courier` broke that assumption: it is legal from `courier_assigned`
and its `to` is `courier_assigned`, because what changes is who is carrying the order,
not where the order is. The check constraint refused the audit event, the enclosing
transaction rolled back, and taking an unanswered assignment off a driver — the single
most common reassignment there is — failed with a 500. The order stayed stuck on a
driver who was not answering.

Fix: migration `20261014000100_reassignment_status_event` **narrows** the constraint
rather than dropping it, because what it protected is real — an event that records
nothing is worse than no event. A self-transition is now permitted only when it
carries a note. `noteFor` in `orders.service.ts` was extended so a reassignment stores
the reason the dispatcher is already required to type, which is the only field on that
row that says what happened. A bare self-event explaining nothing is still refused.

### CRITICAL 2 — a driver could accept an order that had just been reassigned away

Ownership was established by a query that ran _before_ the row lock was taken. The gap
is real: a dispatcher reassigning in the same instant commits between the two, and the
driver's request then arrives holding an ownership answer that is no longer true.
`recordDeliveryLeg` matches on the order, not the courier, so it stamped `acceptedAt`
on the **new** driver's leg and told the branch that somebody who had never seen the
order had accepted it.

Fix: `applyTransition` now takes `byCourierId` and re-checks the holder _under the
lock_, throwing 404 — the same answer a driver gets for an order that was never
theirs, which is both honest and the reply that makes the app drop the job off the
screen instead of retrying. The pre-lock check is kept, documented as existing to
produce the right _message_, not to be the authority.

Both orderings of the race are legal and both are now correct. The invariant asserted
in `verify-races.ts` is the one that matters: a 2xx response never describes another
driver's leg.

### Non-blocking cleanups

- `apps/api/package.json` carried `test:integration` pointing at a `test/` directory
  that never existed; it exited 1 on every invocation. Removed — the integration layer
  is the `verify:*` harness suite, and the gate list should say so.
- `release-stranded-drivers.ts` had a `no-base-to-string` lint error that would have
  printed `[object Object]` in its operator output; narrowed with a `typeof` check.
- `verify-multi-branch.ts` carried a dead `type Branch` from an earlier refactor.

---

## SYSTEM — the twelve components

| Component                                  | State                                      |
| ------------------------------------------ | ------------------------------------------ |
| API (NestJS 11, `/api/v1`, port 4000)      | verified live                              |
| PostgreSQL schema + migrations             | verified; `migrate deploy` clean           |
| Redis (sessions, socket adapter, throttle) | verified live                              |
| Shared contracts (`@jack/contracts`)       | verified; single source of truth for rules |
| Auth / OTP / sessions                      | 35 checks                                  |
| Catalog + inventory                        | 83 checks                                  |
| Cart                                       | 78 checks                                  |
| Checkout + orders + state machine          | 80 checks                                  |
| Payments + COD + settlement                | 68 checks                                  |
| Employee dashboard (3001)                  | 43 + 36 checks                             |
| Admin dashboard (3002)                     | 61 + 20 checks                             |
| Customer app (Flutter)                     | 124 live + 283 widget/unit                 |
| Driver app (Flutter)                       | 91 live + 338 widget/unit                  |

---

## END-TO-END — the thirty-step journey

`apps/api/scripts/verify-e2e.ts`, **104/104 PASS**. One order, one customer, one
branch, one driver; every step taken by the actor who would really take it, holding the
session that actor would really hold. Nothing is set up by writing to the database —
the only direct reads check that the server wrote what it said it wrote, and the only
direct write plants an OTP hash, because the API refuses to tell anybody a code.

Each step is numbered as the brief numbers it, so a failure names the step, not a
route. Where a step is something a client does rather than a request — "GPS starts",
"navigation" — it is tested as the observable the client depends on.

Steps verified, with the assertion that carries each one:

1–5 **Customer.** Login by OTP; browse the branch catalog; add products; checkout.
Order created with `total === subtotal + deliveryFee`, the database agreeing with what
the customer was shown, and `paymentStatus === 'pending'`.

6–10 **Employee.** Order received, accepted, prepared, marked ready, driver assigned.
Step 8 additionally sends a deliberate out-of-order request: it is refused `409
ILLEGAL_STATUS_TRANSITION` by the server, not merely hidden by the UI. Step 10 proves
the dispatcher picker's design — an off-shift driver is still _shown_, cannot be
picked, and the row says why (`DRIVER_UNAVAILABLE`); after `go_online` the same row is
pickable with nothing left to explain.

11–20 **Driver.** Exactly one notification row on
`order_assigned:${orderId}:${courierId}`, addressed to the driver's user id, present in
the driver's own inbox and job list. Accept, reach store, pickup, start delivery. GPS
upload accepted and the tracking window open. Navigation returns a `RouteResult` — a
route or a stated reason, never a gap for the app to fill with a guess of its own.
Arrive; the driver is **not** shown the code they must be told. A wrong-but-well-formed
code is refused `400 OTP_INVALID` and the order stays `arrived`. Delivery completes
with one handover, `verifiedAt` set, a positive `driverEarning`, one `CodCollection`
whose `collectedAmount === expectedAmount === order.total` and `settlementId === null`,
and `paymentStatus` **not** `paid`.

21–25 **Customer.** Live driver, movement, arrival update, completion. Tracking then
stops: `isTracking === false`, `location === null`, and a late upload is answered `201`
with `trackingActive: false, accepted: 0` — accepted as a request, discarded as data.

26–28 **Employee.** Live driver, delivery status, completion. The full eleven-status
audit trail is present, the refused step from 8 left no trace
(`delivery_requested` appears exactly once), and every event names an `actorRole`.

29–30 **Admin.** Authorised statistics and branch data; `/finance/collections?status=collected`
carries this order with zero variance and nothing settled.

Epilogue: order `delivered` with a time and no cancellation, one delivery leg, shelf at
exactly 48 (50 − 2), driver back `online`.

---

## STATE MACHINE

`packages/contracts/src/order-state-machine.ts` is the single authority; the API derives
every permission from it and the dashboards and apps only _render_ `availableActions`.
Audited per transition for actor, authorisation, prerequisites, valid and invalid source
states, cancellation and reassignment.

- **No client can bypass the backend.** Every transition goes through
  `applyTransition`, which re-derives the rule server-side from the persisted status
  under a row lock. A client that posts an action it was not offered gets `409
ILLEGAL_STATUS_TRANSITION`; a client that posts an action belonging to another role
  gets 403; a driver that posts against an order that is not theirs gets 404.
- **Driver leg**: `courier_assigned` → `driver_accepted` → `driver_at_store` →
  `picked_up` → `out_for_delivery` → `arrived` → `delivered`. Each step requires its
  predecessor; none can be skipped (verified at step 8 and across `verify-driver.ts`).
- **`reassign_courier`** is a legal self-transition on `courier_assigned`,
  `requiresReason: true`, `releasesCourier: true`. Both CRITICAL defects above lived
  here and both are fixed.
- **Duplicate requests** are idempotent-by-refusal: the second identical action finds
  the order already past that status and is refused, rather than writing a second leg
  or a second audit row.
- **Cancellation** terminates the machine; `delivered` and `cancelled` offer no actions
  to any actor.

---

## RACE CONDITIONS

`apps/api/scripts/verify-races.ts`, **73/73 PASS**, covering all nine named scenarios.
Conflicts are resolved by a Postgres row lock or a unique index — never by application
ordering, never by a read-then-write.

| Guard                                                           | Protects                                   |
| --------------------------------------------------------------- | ------------------------------------------ |
| `SELECT … FOR UPDATE` on the order row                          | every status transition                    |
| `SELECT … FOR UPDATE` on the **courier** row in `assignCourier` | double-assignment of one driver            |
| `SELECT … FOR UPDATE` in checkout                               | stock and price at the moment of order     |
| `SELECT … FOR UPDATE` in inventory                              | negative stock (`NEGATIVE_STOCK_REJECTED`) |
| `SELECT … FOR UPDATE` in finance and payments                   | settlement arithmetic                      |
| unique `payment_webhook_events (provider, provider_event_id)`   | replayed provider webhooks                 |
| unique `notifications.dedupe_key`                               | duplicate push                             |
| unique `delivery_locations (delivery_id, recorded_at)`          | replayed GPS batches                       |
| unique `deliveries.order_id`                                    | two legs on one order                      |
| unique `cod_collections.order_id`                               | double-counting cash                       |
| unique `couriers.user_id`                                       | two courier identities on one login        |

Scenario 3 (accept racing reassignment) deserves a note: both orderings are legal, so
the assertion is not "the acceptance fails" but "the reply matches the ordering that
actually happened, and a 2xx never names a driver other than the caller". That is the
invariant; asserting a single ordering would have been asserting a coin toss.

Dedupe keys are deliberate rather than uniform: `driver_arrived:${orderId}:${instant}`
carries the arrival time because a driver can genuinely arrive twice, while
`order_delivered:${orderId}` carries none because they cannot deliver twice.

---

## NETWORK

Verified: no false success UI. Every mutating call in both Flutter apps resolves
through a repository that surfaces failure as failure; the optimistic paths roll back
on error, and the driver app's action buttons stay disabled until the server answers.
A late GPS upload against a closed window is answered truthfully (`accepted: 0`) rather
than silently absorbed. Partial state is reconciled by re-reading the order rather than
by trusting the local copy.

**Unverified:** real slow and intermittent connections, carrier-level packet loss, and
captive-portal style failures, beyond what the widget tests simulate. See
[Unverified](#unverified).

---

## DRIVER BACKGROUND — unverified

Not tested. No physical Android device was available, and the behaviours in this
section are properties of Android's process and power management, which an emulator
does not reproduce faithfully and a widget test cannot reproduce at all. Reported as a
gap, not as a pass.

---

## SECURITY

Repository swept for every pattern the brief names. **No secret values are printed
here.**

- **Hardcoded OTP / password / token / driver id / order id:** none outside test
  fixtures and the `verify-*` harnesses, which generate their own data under the
  `harness-` prefix and plant OTP hashes through the same HMAC the server uses.
- **Fake GPS / fake customer location:** none. Zero matches for `mockLocation` in any
  source directory. Coordinates in tests are test data, not production fallbacks.
- **Debug bypass:** zero matches for `bypass|skipAuth|devMode|kDebugMode|hardcod|FIXME|XXX`
  across all source directories.
- **Insecure role checks:** every endpoint derives authorisation server-side from the
  session and the state machine. One documented exception is intentional and recorded
  in `UsersController`: a `branch_manager` may **read** the roster of their own branch.
  Every write to an account stays admin-only, which `verify-e2e.ts` step 29 asserts as
  a write — an employee attempting to create an account gets 403 and no row appears.
- **Secrets:** only `.env.example` is tracked. The one credential present in the
  repository is the embedded development database's local password in
  `scripts/local-db.ts`, which guards a throwaway Postgres on `localhost:5433` and is
  not a production path.
- **Production boot guards** (`apps/api/src/config/env.ts`): the API refuses to start
  in production with `PUSH_TRANSPORT=log`, `OTP_TRANSPORT=dev`,
  `PAYMENT_PROVIDER=mock`, identical access and refresh secrets, or missing
  `CORS_ORIGINS` / `REDIS_URL` / `MOYASAR_WEBHOOK_SECRET`. JWT secrets must be at least
  32 characters. A misconfigured deploy fails loudly at boot rather than quietly in
  traffic.

---

## FINANCIAL QA

**The client cannot control any authoritative financial value.** `checkoutSchema`
accepts no money field at all; `expectedTotal` exists only for drift detection and its
sole effect is to refuse the order with `PRICE_CHANGED` if the server's arithmetic
disagrees with what the customer was shown. Prices, delivery fee, VAT and discounts are
read from the branch and catalog inside the locked transaction.

All money is `Int` halalas (1 SAR = 100). No float appears anywhere in a money
pipeline, so no rounding drift is possible.

`DELIVERED ≠ CASH_SETTLED` is enforced as a separate ledger: a cash delivery creates a
`CodCollection` debt and leaves `paymentStatus` where it was. Settlement is an
admin-side act with its own lock and its own audit. Migration
`20261014000000_cash_money_non_negative` adds database-level non-negativity to the cash
columns, so even a bug cannot write a negative balance.

---

## DATABASE

**The database was never reset.** `db:reset` and `db:local:reset` were not run at any
point in this phase. Schema changes were applied with `prisma migrate deploy` only. The
two new migrations are additive: one narrows a check constraint, one adds non-negative
constraints. Both are forward-only and neither drops or rewrites data.

Harness data is namespaced (`harness-`, `harness-e2e-`) so repeated runs accumulate
test rows without colliding with or overwriting seeded data.

---

## PERFORMANCE

Rate limiting is **120 requests / 60 s per IP**. It is working correctly, and it is
worth recording how it distorted this phase's measurements: running harnesses
back-to-back drains one shared budget, so the Employee harness showed 9 ×
`429 RATE_LIMIT_EXCEEDED` on a crowded run and looked like a regression. It was not —
re-run alone it was 43/0.

The Catalog harness had the same interaction _inside_ a single test: an 80-removal burst
deliberately exceeds the budget. The assertion was made exact rather than approximate —
throttled calls never reached the shelf, so they are counted separately and
`drained + refused + throttled === 80` must hold exactly. That is deterministic, where
racing the limiter's window was not.

Operational note for anyone re-running the suite: leave 60 s between harnesses, or run
them individually.

---

## PRODUCTION LOGGING

`pino` + `pino-http` on the API with request-scoped correlation. Errors carry a code,
not a stack, to the client. No secret, token, OTP code, delivery code or password is
logged at any level — the delivery code in particular is redacted even from the driver's
own order payload. `helmet` is enabled. The Flutter apps log through a single sink that
is silent in release builds.

---

## BUILD — all five apps

| Gate                                                | Result                         |
| --------------------------------------------------- | ------------------------------ |
| `pnpm verify` (format:check, lint, typecheck, test) | **green**                      |
| API unit tests (Vitest)                             | **361 passed**                 |
| Live integration/E2E harnesses (14 scripts)         | **963 checks, 0 failures**     |
| `pnpm verify:driver` (dart format, analyze, test)   | **338 passed**                 |
| `pnpm verify:customer` (dart format, analyze, test) | **283 passed**                 |
| API production build (`nest build`)                 | **success**                    |
| Employee production build (Next.js)                 | **success**, clean route table |
| Admin production build (Next.js)                    | **success**, clean route table |
| Driver release APK                                  | **success**, 52.9 MB           |
| Customer release APK                                | **success**, 54.5 MB           |

Harness detail: auth 35, catalog 83, cart 78, orders 80, payments 68, employee 43,
admin 61, admin-settings 20, dashboards 36, customer-app 124, driver 91, multi-branch
67, races 73, e2e 104.

Note: both Flutter builds report "38 packages have newer versions incompatible with
dependency constraints". Informational. One pin is load-bearing and must stay:
`path_provider_foundation: 2.4.1`, because newer versions enable the native-assets hook
runner, which fails on paths containing a space.

---

## MULTI-BRANCH

`apps/api/scripts/verify-multi-branch.ts`, **67/67 PASS**. Branch isolation holds on
every read and every write: catalog, stock, orders, couriers, statistics and finance are
all scoped by branch server-side, and a `branch_manager` of branch A cannot read or
touch branch B through any route. Cross-branch assignment is refused with a reason code
rather than silently filtered.

---

## REGRESSION

Both CRITICAL defects above were caused by the driver leg landing on top of code written
before it existed. Neither was ignored, neither was worked around in the client, and in
both cases the original feature was retested after the fix:

- The constraint fix was regression-tested against all four reassignment-touching
  harnesses (orders, driver, multi-branch, races) plus the 361 unit tests, confirming
  that ordinary status transitions and cancellations still write the audit rows they
  always did and that a bare self-event with no note is still refused.
- The ownership fix was regression-tested the same way, confirming that a driver's
  normal accept — the overwhelmingly common case, with no reassignment in flight —
  still succeeds and still writes exactly one leg.

Twelve harness failures were adjudicated during this phase by reading the
implementation before changing anything. **Eleven were wrong assertions and were
fixed in the harness; one was the rate limiter.** No third production defect was found.
The reasoning for each is recorded as a comment at the assertion, so the next person to
read it does not have to re-derive why the code is right.

---

## Unverified

Carry these into a manual pass on a real Android device before production:

1. Driver app with the screen locked — does location keep flowing?
2. Driver app backgrounded, then reopened — is state restored from the server?
3. Driver app behind Google Maps for a full delivery leg.
4. GPS switched off mid-delivery — does the app say so, and does the customer's
   tracking go stale rather than freeze on a lie?
5. Location permission revoked mid-delivery, and revoked before accepting.
6. Battery optimisation enabled by the OEM (Xiaomi/Huawei/Samsung are the strict ones).
7. Network lost mid-leg and recovered — does the queued GPS batch reconcile without
   duplicating, and does the pending action replay or fail cleanly?
8. Real slow and intermittent connections across the customer and driver apps.

---

## Operational notes

- The development database is **embedded Postgres, not Docker**:
  `pnpm --filter @jack/api db:local` boots Postgres 18 into `apps/api/.pgdata` on port 5433. It is long-lived; if a harness reports `P1001`, restart it. **Never** run
  `db:local:reset` or `db:reset`.
- `verify:dashboards` requires the Employee (3001) and Admin (3002) dashboards to be
  running.
- `apps/api` resolves `@jack/contracts` from built `dist` — after editing contracts run
  `pnpm --filter @jack/contracts build`.
- Flutter builds on a machine whose temp path contains non-ASCII characters need
  `TEMP`/`TMP` overridden to an ASCII path.
