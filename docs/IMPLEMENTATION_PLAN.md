# Jack Market — Implementation Plan

Status: **DRAFT — awaiting sign-off on Section 6 blockers before any code is written.**
Prepared: 2026-08-26

---

## 0. Repository Inspection Report

### 0.1 Repository state

| Check                 | Result                                                                         |
| --------------------- | ------------------------------------------------------------------------------ |
| Local path            | `C:\Users\musab nage\Documents\jack`                                           |
| Local contents        | **Empty** — zero files, zero directories                                       |
| Local git             | Initialised this session (`main`, no commits)                                  |
| Remote                | `https://github.com/musabnage-beep/jack.git` — private, `size: 0`, **no refs** |
| Framework / packages  | None                                                                           |
| Existing backend      | None                                                                           |
| Existing database     | None                                                                           |
| Environment variables | None                                                                           |
| Routes / auth / UI    | None                                                                           |

**Conclusion:** this is a greenfield build. Development Rules #3 and #4 ("never delete working
functionality", "never replace working backend logic") have nothing to protect — there is no
prior art to preserve in this repo.

> ⚠️ Separate finding: `C:\Users\musab nage\` (the Windows home directory) is itself a git
> repository whose remote is `musabnage-beep/rihlat.git`, currently on branch `feat/wms-rebuild`.
> This places `Downloads`, `Desktop`, `.ssh`, `.aws` and `.claude` inside a git working tree —
> a credential-leak risk. Not touched. Recommend remediation separately.

### 0.2 Pre-existing design documents (found in `~/Downloads`, not in the repo)

| Document                              | Date       | Content                                                                                              |
| ------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| `Jack Market Architecture.pdf`        | Aug 2026   | System architecture, NestJS module tree, full DB schema, data flows, integrations, security, roadmap |
| `Jack-Market-Full-Specs-Updated.docx` | 2026-08-21 | Executive summary, tech stack table, functional specs, visual identity, 4-branch structure, NFRs     |

These are treated as **secondary** sources. The prompt in this session is the **primary**
source of truth and overrides them wherever they conflict (see Section 1).

### 0.3 Business context extracted from those documents

- **Region:** Southern Saudi Arabia.
- **Branches:** exactly **4**, each with fully independent inventory.
- **Languages:** Arabic + English, RTL/LTR (`name_ar`/`name_en` pattern throughout the schema).
- **VAT:** 15% (Saudi standard rate).
- **NFRs:** page load < 2s, API p95 < 200 ms, uptime > 99%, 10,000 concurrent users.
- **Payment methods:** card, digital wallet, cash on delivery.

### 0.4 Local toolchain audit

| Tool                        | Status                                                                     |
| --------------------------- | -------------------------------------------------------------------------- |
| Node.js                     | ✅ v25.8.1                                                                 |
| npm / pnpm                  | ✅ 11.11.0 / 10.32.1                                                       |
| Flutter                     | ✅ 3.41.4 stable (`~/Documents/flutter`)                                   |
| Dart                        | ✅ 3.11.1                                                                  |
| Python                      | ✅ 3.11.9                                                                  |
| Git                         | ✅ 2.53.0                                                                  |
| Chrome (Flutter web target) | ✅                                                                         |
| Android SDK                 | ⚠️ 36.1.0 — **installed at a path containing a space**, unsupported by NDK |
| Docker                      | ❌ not installed                                                           |
| PostgreSQL (`psql`)         | ❌ not installed                                                           |
| Redis                       | ❌ not installed                                                           |
| Visual Studio C++           | ❌ not installed (only blocks Windows desktop target — not required)       |

**Environment blockers to resolve in Phase 0:**

1. **Android SDK path contains a space** (`C:\Users\musab nage\AppData\Local\Android\sdk`).
   NDK tooling will fail. Fix: relocate the SDK to e.g. `C:\Android\sdk` and set `ANDROID_HOME`.
2. **Gradle launcher crash on this machine** (known, previously diagnosed): the username contains
   a space, pushing the JDK 17 AF_UNIX socket path past the 108-character limit. Every Gradle
   invocation must run with:
   ```
   JAVA_HOME="/c/Program Files/Microsoft/jdk-17.0.18.8-hotspot"
   JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:\\t -Djava.io.tmpdir=C:\\t"
   ```
   with `C:\t` existing. This will be encoded in the build scripts, not left to memory.
3. **No local Postgres/Redis/Docker.** See blocker B4.

---

## 1. Conflicts Between the New Brief and the Existing Documents

Every conflict below is resolved **in favour of the new brief**.

| #   | Existing documents say                                                                                        | New brief says                                         | Resolution                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | Driver App (Flutter), driver login, GPS app, driver wallet, driver earnings, driver dashboard, driver ratings | **No driver application of any kind**                  | ~~**No driver app.** Delivery is store-managed.~~ **Superseded — see §1.2.** A Driver App was commissioned later and is built. Employees retain the full delivery lifecycle regardless.    |
| C2  | Roles: `customer, merchant, driver, admin`                                                                    | Customer / Employee / Admin                            | Roles are **`customer`, `employee`, `admin`, `driver`**. `merchant` → `employee`. `driver` was deleted here and **restored in §1.2**; it is the narrowest of the four.                     |
| C3  | One "Merchant Dashboard"                                                                                      | **Two** separate Next.js apps: Employee + Admin        | Two distinct Next.js applications with distinct RBAC scopes.                                                                                                                               |
| C4  | Primary colours `#667eea` / `#764ba2` (indigo-blue)                                                           | `#6D28D9` / `#7C3AED` / `#A78BFA` / `#EDE9FE` (violet) | **New palette wins.** Old hexes are discarded entirely.                                                                                                                                    |
| C5  | Payments: Telr + STC Pay _(PDF)_ **vs** Stripe + Apple Pay + Google Pay _(DOCX)_                              | not specified                                          | **Unresolved — blocker B2.**                                                                                                                                                               |
| C6  | Maps: OpenStreetMap + Leaflet _(PDF)_ **vs** Google Maps API _(DOCX)_                                         | not specified                                          | **Resolved in favour of the DOCX — Google Maps.** Decided by the client, Oct 2026, with PART 6. See B3.                                                                                    |
| C7  | `drivers` table with auth, wallet, live GPS, self-service status                                              | no driver interface                                    | Still a **`couriers`** table, not a `drivers` one. **§1.2** extended it with an optional account rather than adding a second table. No wallet and no live GPS in either version.           |
| C8  | ORM: TypeORM                                                                                                  | not specified                                          | **Prisma** recommended (stronger type-safety, first-class migrations, better generated types for the shared package). Reversible decision — flag now if TypeORM is contractually required. |

### 1.1 What "store-managed delivery" means concretely

> **Superseded by §1.2, PART 5 and PART 6.** This section describes the original
> store-managed scope, in which no driver device existed. A Driver App was later
> commissioned: it streams real GPS, so tracking is now a live pin on a Google map.
> The paragraphs below are kept as the record of why the earlier design looked as it
> did. Employees retain the full delivery lifecycle either way.

There is no GPS stream from a driver device, because there is no driver device in scope.
Therefore **customer order tracking is status-based, not map-based**: a stepper/timeline driven
by server-emitted status transitions over WebSocket, not a live moving pin.

A map is still used for **address selection at checkout** and for **displaying the delivery
address** to employees. If a live-tracking map is contractually required, it must come from a
future third-party courier provider webhook — integrated backend-side only (per the brief).

### 1.2 Supersession: the Driver App (PART 1)

A later brief reversed C1 and commissioned a **dedicated Android Driver App** on the same
backend, database and auth system. §1.1 above is kept as written because it is the record of
why the system was shaped this way, and most of it still holds. What changed:

- **`driver` is a fourth role**, and the narrowest. It is not staff. The three helpers that
  grant branch authority — `assertBranchAccess`, `branchFilterFor`, `resolveBranchId` — test for
  `employee` by name, so widening the role list did not widen them. Asserted in
  `branch-scope.test.ts`.
- **`couriers` was extended, not replaced.** An optional `user_id` turns a courier row into a
  driver who can sign in. A row without one behaves exactly as it did before: the external
  courier at Sharurah is seeded that way on purpose, so every dispatch path keeps being
  exercised for a rider with no app.
- **Drivers sign in through the existing OTP endpoints**, not a second auth system. A DB check
  constraint forbids a driver account from holding a password hash, which is what makes it
  impossible for one to reach the staff login path.
- **Delivery is still store-managed.** The store accepts, cancels and dispatches. A driver
  answers the assignment handed to them (accept or decline) and reports the leg they are
  walking — at the store, picked up, on the road, arrived, delivered, failed. Branch staff keep
  every one of those reports except the two that are claims about a particular person
  (`accept_assignment`, `mark_at_store`), because a driver's phone goes flat but the store must
  still be able to close the order out. See §4 for the full table.
- **Still no live GPS stream and still no driver wallet.** Customer tracking remains
  status-based, exactly as §1.1 describes. Driver earnings are a read-only aggregate over
  delivered orders, not a balance the system holds or pays out.

---

## 2. Target Architecture

### 2.1 Monorepo layout

```
jack/
├── apps/
│   ├── api/          NestJS 11 — modular monolith, REST + WebSocket
│   ├── admin/        Next.js 15 (App Router) — Admin Dashboard
│   ├── employee/     Next.js 15 (App Router) — Employee Dashboard
│   └── mobile/       Flutter 3.41 — Customer app (iOS + Android)
├── packages/
│   ├── contracts/    Zod schemas + TS types + generated OpenAPI client (single source of truth)
│   ├── ui/           Shared React component library (shadcn/ui + Tailwind), consumed by both dashboards
│   └── tokens/       Design tokens (JSON) → CSS vars + Tailwind preset + Dart theme
├── docs/
├── .github/workflows/
└── infra/            docker-compose (local Postgres + Redis), migration & seed scripts
```

Tooling: **pnpm workspaces + Turborepo**. Flutter sits outside the JS graph and is driven by
its own scripts, but is orchestrated by the same top-level task runner.

### 2.2 Stack

| Layer           | Choice                                                                                                           | Rationale                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Backend         | NestJS 11 (modular monolith)                                                                                     | Matches architecture doc; DI + guards + interceptors map cleanly onto the RBAC/validation requirements |
| DB              | PostgreSQL 16                                                                                                    | Per docs; transactions + row locks required for inventory                                              |
| ORM             | Prisma                                                                                                           | Type-safe, migration-first, interactive transactions                                                   |
| Cache / pub-sub | Redis 7                                                                                                          | Sessions, catalog cache, WebSocket fan-out, idempotency keys, rate limiting                            |
| Realtime        | Socket.IO over Redis adapter                                                                                     | Order status push to customer/employee/admin                                                           |
| Validation      | Zod (shared) + `nestjs-zod`                                                                                      | One schema definition reused by API and both dashboards                                                |
| Auth            | JWT access (15 min) + rotating refresh (7 d, httpOnly cookie for web, secure storage for mobile)                 | Per architecture doc                                                                                   |
| Dashboards      | Next.js 15 App Router, TypeScript strict, Tailwind, shadcn/ui, TanStack Query, Recharts                          |                                                                                                        |
| Mobile          | Flutter, Riverpod, Dio, go_router, freezed                                                                       |                                                                                                        |
| Testing         | Vitest/Jest + Supertest + Testcontainers (API), Playwright (web E2E), `flutter_test` + integration_test (mobile) |                                                                                                        |
| CI              | GitHub Actions                                                                                                   | format → lint → typecheck → unit → integration → build                                                 |

### 2.3 Design system

Tokens are authored once in `packages/tokens` and compiled to three targets so the Flutter app
and both dashboards are guaranteed identical.

```
primary        #6D28D9    secondary      #7C3AED
lavender       #A78BFA    lavender-light #EDE9FE
bg             #FFFFFF    bg-soft        #F8F6FC
text           #171322    text-secondary #6B6575
success        #16A34A    warning        #F59E0B    error #DC2626
```

Enforced constraints (from `ui-ux-pro-max` priority rules):

- Purple is an **accent and primary-action colour only** — full-bleed purple is permitted on the
  Splash screen and nowhere else.
- No gradients beyond the Splash.
- `#6B6575` on `#FFFFFF` = 5.4:1 ✅ AA. `#A78BFA` is **decorative/large-text only** — it fails
  4.5:1 on white and must never carry body text.
- Touch targets ≥ 44×44 pt, ≥ 8 px apart.
- SVG icon set only (one family, one stroke width). No emoji as icons.
- Motion 150–300 ms; `transform`/`opacity` only; `prefers-reduced-motion` respected.

---

## 3. Data Model

Roles: `customer | employee | admin`. Every table carries `created_at`, `updated_at`, and
soft-delete `deleted_at` where recoverability matters.

```
users                id, phone_number(uniq), email(uniq), password_hash, full_name,
                     role, branch_id(FK, employees only), status, locale, ...
addresses            id, user_id, label, line, city, lat, lng, is_default
branches             id, name_ar/en, address_ar/en, lat, lng, phone,
                     opening_time, closing_time, delivery_radius_km, is_active
categories           id, parent_id, name_ar/en, image_url, sort_order, is_active
products             id, name_ar/en, description_ar/en, category_id, image_urls[],
                     base_price, unit, is_active            ← catalog definition
branch_products      id, branch_id, product_id, price, cost_price, stock_quantity,
                     low_stock_threshold, is_available      ← per-branch price + stock
                     UNIQUE(branch_id, product_id)          ← independent inventory
inventory_movements  id, branch_product_id, delta, reason(sale|restock|adjust|cancel|return),
                     order_id, actor_id, created_at         ← full audit trail
carts / cart_items   server-owned cart; prices always re-resolved at checkout
orders               id, order_number(uniq), customer_id, branch_id, status,
                     subtotal, discount_amount, vat_amount, delivery_fee, total_amount,
                     coupon_id, payment_method, payment_status, address snapshot(JSONB),
                     lat, lng, placed_at, delivered_at, cancelled_at, cancel_reason
order_items          id, order_id, product_id, name_snapshot, quantity,
                     unit_price_snapshot, line_total, notes
order_status_history id, order_id, from_status, to_status, actor_id, note, created_at
couriers             id, branch_id, full_name, phone, vehicle_type, plate, is_active
                     ← NO login, NO app. Reference data managed by employees.
deliveries           id, order_id(uniq), branch_id, courier_id, requested_at, assigned_at,
                     accepted_at, at_store_at, picked_up_at, dispatched_at, arrived_at,
                     delivered_at, failed_at, failure_reason,
                     decline_count, last_decline_reason
coupons              id, code(uniq), discount_type, discount_value, max_usage, current_usage,
                     max_usage_per_user, min_order_amount, branch_scope, valid_from, valid_until, status
coupon_redemptions   id, coupon_id, user_id, order_id  UNIQUE(coupon_id, order_id)
payments             id, order_id, provider, provider_ref, amount, currency, status,
                     raw_payload(JSONB), idempotency_key(uniq)
refunds              id, payment_id, amount, reason, status, provider_ref
idempotency_keys     key(PK), user_id, endpoint, request_hash, response_snapshot, expires_at
settings             key(PK), value(JSONB)   ← VAT rate, delivery fee rules, feature flags
audit_logs           id, actor_id, action, entity, entity_id, before, after, ip, created_at
notifications        id, user_id, type, title_ar/en, body_ar/en, data, read_at
```

**Critical separation:** `products` holds the shared catalog; `branch_products` holds
**per-branch price and stock**. This is what makes the 4 branches genuinely independent, and it
is the row that gets locked during checkout.

---

## 4. Order State Machine

Single authoritative enum. Transitions are enforced server-side; any illegal transition returns
`409 Conflict`. Every transition writes an `order_status_history` row.

```
                    ┌──────────── cancelled (customer: only while pending|confirmed)
                    │             (staff: any pre-delivered state, with reason)
pending ──accept──> confirmed ──start──> preparing ──ready──> ready
                                                                 │
                                                    request_store_delivery
                                                                 ▼
                                                        delivery_requested <──┐
                                                                 │            │
                                                  mark_courier_assigned       │ decline_assignment
                                                                 ▼            │ (driver, with reason)
                                                          courier_assigned ───┘
                                                                 │ accept_assignment (driver only)
                                                                 ▼
                                                          driver_accepted
                                                                 │ mark_at_store (driver only)
                                                                 ▼
                                                          driver_at_store
                                                                 │ mark_picked_up
                                                                 ▼
                                                            picked_up
                                                                 │ mark_out_for_delivery
                                                                 ▼
                                                         out_for_delivery
                                                                 │ mark_arrived
                                                                 ▼
                                                             arrived
                                                                 │ mark_delivered
                                                                 ▼
                                                            delivered ──> (refund path)

  delivery_failed  ← mark_delivery_failed, with reason, from any status on the
                     delivery leg; ──> retry_delivery | cancel
```

The authoritative table is `TRANSITIONS` in `packages/contracts/src/order-state-machine.ts`.
The diagram is a reading of it, never the other way round.

Who may invoke what. `STORE_STAFF` is `employee | branch_manager | admin`; a driver reaches
these only for an order the signed-in driver is actually carrying, which the driver endpoints
establish before the table is consulted.

| Action                   | Transition                                                              | Actors          | Notes                                                       |
| ------------------------ | ----------------------------------------------------------------------- | --------------- | ----------------------------------------------------------- |
| `accept`                 | `pending → confirmed`                                                   | staff           | branch-scoped; stock already reserved                       |
| `start_preparing`        | `confirmed → preparing`                                                 | staff           |                                                             |
| `mark_ready`             | `preparing → ready`                                                     | staff           |                                                             |
| `request_store_delivery` | `ready → delivery_requested`                                            | staff           | creates the `OrderDelivery` row                             |
| `mark_courier_assigned`  | `delivery_requested → courier_assigned`                                 | staff           | active courier in the same branch; first assignment only    |
| `reassign_courier`       | `courier_assigned\|driver_accepted\|driver_at_store → courier_assigned` | staff           | reason required; releases the previous courier              |
| `accept_assignment`      | `courier_assigned → driver_accepted`                                    | **driver only** | nobody accepts on a driver's behalf                         |
| `decline_assignment`     | `courier_assigned → delivery_requested`                                 | **driver only** | reason required; returns to the queue, never auto-reassigns |
| `mark_at_store`          | `driver_accepted → driver_at_store`                                     | **driver only** | stamps `atStoreAt`; a claim only the driver can make        |
| `mark_picked_up`         | `driver_at_store → picked_up`                                           | staff + driver  |                                                             |
| `mark_picked_up`         | `driver_accepted\|courier_assigned → picked_up`                         | staff           | dead phone at the counter; external rider with no app       |
| `mark_out_for_delivery`  | `picked_up → out_for_delivery`                                          | staff + driver  |                                                             |
| `mark_arrived`           | `out_for_delivery → arrived`                                            | staff + driver  | a refinement, not a gate                                    |
| `mark_delivered`         | `out_for_delivery\|arrived → delivered`                                 | staff + driver  | COD settles in the same tx; releases the courier            |
| `mark_delivery_failed`   | any delivery-leg status → `delivery_failed`                             | staff + driver  | reason required; releases the courier                       |
| `retry_delivery`         | `delivery_failed → delivery_requested`                                  | staff           |                                                             |
| `cancel`                 | any pre-delivered status → `cancelled`                                  | staff           | reason required; restocks; releases the courier             |

The customer's stepper is deliberately coarser than this list: `CUSTOMER_TRACKING_STEPS` is six
milestones, the whole dispatch leg collapses into one, and `arrived` shares a step with
`out_for_delivery`. That is what keeps the stepper monotonic when a driver declines an
assignment and the order falls back to `delivery_requested`.

### 4.1 Checkout transaction (the highest-risk path)

Executed inside **one** Postgres transaction with `SELECT … FOR UPDATE` on every
`branch_products` row in the cart:

1. Resolve `Idempotency-Key`; if a completed response exists, replay it and stop.
2. Lock each `branch_products` row (ordered by id, to prevent deadlock).
3. Re-read authoritative `price` and `stock_quantity` — **client-sent prices are discarded**.
4. Reject if `stock_quantity < quantity` → `409` listing the offending items.
5. Validate coupon server-side: existence, window, status, `min_order_amount`, global cap,
   per-user cap, branch scope.
6. Compute `subtotal → discount → vat (rate from settings) → delivery_fee → total`. Money is
   handled in **integer halalas**; never floats.
7. Decrement stock; insert `inventory_movements`. A `CHECK (stock_quantity >= 0)` constraint is
   the last line of defence.
8. Insert `orders` + `order_items` with **price snapshots**.
9. Increment `coupons.current_usage`; insert `coupon_redemptions`.
10. Persist the idempotent response; commit.
11. **After commit:** create the payment intent, emit WebSocket + push notification.

Cancellation reverses steps 7 and 9 in a compensating transaction.

---

## 5. Delivery Phases

No phase begins until the previous phase's exit criteria are green.
Every phase ends with: `format → lint → typecheck → unit → integration → build`, plus a
short written report.

| #      | Phase                       | Deliverables                                                                                                                                                                                                              | Exit criteria                                                                                                                                                                |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0**  | Foundations                 | Monorepo, pnpm+Turbo, TS strict, ESLint/Prettier, Husky, commitlint, CI skeleton, `infra/docker-compose.yml` (Postgres+Redis), `.env.example`, Android SDK relocation, Gradle workaround baked into scripts               | CI green on empty repo; `docker compose up` serves Postgres + Redis; `flutter doctor` clean for Android                                                                      |
| **1**  | Design tokens               | `packages/tokens` → CSS vars + Tailwind preset + `app_theme.dart`; contrast test suite                                                                                                                                    | Automated test proves every text/background pair ≥ 4.5:1                                                                                                                     |
| **2**  | Data layer                  | Prisma schema, all migrations, seed (4 branches, categories, products, admin + employee users, coupons, VAT setting)                                                                                                      | `migrate deploy` clean from scratch; seed idempotent; constraint tests pass                                                                                                  |
| **3**  | Auth & RBAC                 | Register/login/refresh/logout, OTP scaffold, bcrypt, JWT guards, `@Roles()`, branch-scope guard, rate limiting, Helmet, CORS allowlist                                                                                    | Integration tests: customer cannot reach employee routes; employee cannot reach another branch's data; admin-only routes locked; refresh rotation + reuse detection          |
| **4**  | Catalog & inventory API     | Branches, categories, products, branch-products, search/filter/pagination, image upload, stock adjustments with audit trail                                                                                               | Contract tests on every endpoint; negative stock impossible under concurrent load test                                                                                       |
| **5**  | Cart, coupons, VAT, pricing | Server-owned cart, coupon validation engine, VAT + delivery-fee calculators, price quote endpoint                                                                                                                         | Property tests on the money engine; a tampered client price is always rejected                                                                                               |
| **6**  | Orders & state machine      | Checkout transaction, idempotency, status machine, history, cancellation + compensation, WebSocket gateway                                                                                                                | Concurrency test: 50 parallel checkouts on 10 units of stock → exactly 10 succeed, 40 receive `409`, stock lands at 0. Duplicate `Idempotency-Key` creates exactly one order |
| **7**  | Payments                    | Provider adapter behind an interface, intent creation, **webhook is the only source of truth** for `payment_status`, signature verification, COD path, refunds                                                            | Sandbox happy path, failure path, replayed webhook, out-of-order webhook — all covered                                                                                       |
| **8**  | Employee Dashboard          | Login, live order queue, the 8 workflow actions, product & inventory management, couriers CRUD, reports                                                                                                                   | Playwright E2E walks a real order from `pending` to `delivered`; zero console errors; zero TS errors                                                                         |
| **9**  | Admin Dashboard             | Users, employees, branches, categories, products, inventory, orders, delivery settings, payment settings, coupons, VAT, reports, system settings, audit log viewer                                                        | Playwright E2E for every CRUD; RBAC enforced in UI _and_ re-verified server-side                                                                                             |
| **10** | Flutter customer app        | Splash → auth → location → home → categories → products → detail → cart → checkout → address → delivery → payment → confirmation → tracking → history → profile. AR/EN + RTL. Offline/empty/error/retry states throughout | `flutter analyze` zero issues; widget + integration tests green; release builds for both platforms                                                                           |
| **11** | Hardening & release         | Load test vs the 200 ms p95 target, Sentry, structured logging, health checks, backups, runbook, deploy pipelines                                                                                                         | NFR targets met and documented                                                                                                                                               |

**Phase 10 cannot start until the UI reference images are supplied** (blocker B1) — the brief
requires reproducing them, and inventing a design would violate "DO NOT redesign the interface".
Phases 0–9 are unblocked on that point, except that Phases 8–9 will use the token system and
`ui-ux-pro-max` rules for dashboard layout, since the reference images appear to target the
mobile app.

---

## 6. Blocker Resolutions (defaults applied — override any of these at any time)

Work proceeds on the defaults below rather than stalling. Each one is isolated behind an
interface or a config value so reversing it is cheap.

| #    | Decision taken                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Reversal cost                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| B1   | Build the mobile UI from the written spec + the exact palette in §2, using `ui-ux-pro-max` rules. Screens are assembled from a token-driven widget library so a later pixel match against real references is a theme/layout edit, not a rewrite.                                                                                                                                                                                                                                                                                                                               | Low–medium                   |
| B2   | **Moyasar** (mada + Visa/MC + Apple Pay + STC Pay) behind a `PaymentProvider` interface, plus a `CodProvider`. A `MockProvider` drives tests until sandbox keys arrive.                                                                                                                                                                                                                                                                                                                                                                                                        | Low — swap one adapter       |
| B3   | ~~OpenStreetMap + MapLibre/Leaflet, Nominatim geocoding~~ **Superseded Oct 2026: Google Maps**, chosen by the client with PART 6, resolving C6 in favour of the DOCX. Maps SDK on both Flutter apps, Maps JS on both dashboards, Directions for routes and ETA — all behind a `RouteProvider` interface in `apps/api/src/routing`, which is the only place the vendor is named. Requires a Google Cloud billing account and three keys (Android, iOS, server). **Its ToS forbids drawing Google Directions data on a non-Google map, so the dashboards may not keep Leaflet.** | Low — swap one adapter       |
| B4   | Local dev via `infra/docker-compose.yml`; if Docker is absent, `DATABASE_URL`/`REDIS_URL` point at Neon + Upstash. Production target: API on **Railway/Render** (persistent process, required by the WebSocket gateway), dashboards on **Vercel**.                                                                                                                                                                                                                                                                                                                             | None — env vars              |
| B5.1 | **Prisma** (migrations, type-safety, `$transaction` with raw `FOR UPDATE` where needed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | High — do not revisit late   |
| B5.2 | ~~Customer tracking is status-based; no live pin, because no driver device exists.~~ **Superseded by PART 5 + PART 6.** A Driver App exists and streams real GPS, so customer tracking is a **live pin on a map plus** the status stepper — the stepper stays, because it is what answers "where is my order" before dispatch and after delivery, when there is deliberately no pin.                                                                                                                                                                                           | Low                          |
| B5.3 | VAT **15%** and currency **SAR** live in `settings`; delivery fee is **per-branch** with a free-delivery threshold. Nothing hardcoded.                                                                                                                                                                                                                                                                                                                                                                                                                                         | None — DB values             |
| B5.4 | Customers: **phone + OTP** primary, email + password optional. Employees/Admin: **email + password** only, with account lockout.                                                                                                                                                                                                                                                                                                                                                                                                                                               | Medium                       |
| B5.5 | **Arabic default + English**, full RTL/LTR from day one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | High if deferred — do it now |

### B1 detail — UI reference images are missing 🔴

The brief states the attached images are "the primary visual source of truth" and forbids
redesigning. **No images were attached to this conversation, and none exist in the repo.**
Needed: Splash, Home, Categories, Product Details, Cart, Checkout, Address, Delivery, Payment,
Order Confirmation, Order Tracking, Order History, Account, bottom navigation.
Figma link or PNGs both work. Supplying them later is still valuable: the mobile screens are
built on a token-driven widget library, so matching real references becomes a theming pass.

### Secrets still required (do not block current work)

| Key                                              | Needed by      | Until then                   |
| ------------------------------------------------ | -------------- | ---------------------------- |
| `MOYASAR_SECRET_KEY` / `MOYASAR_PUBLISHABLE_KEY` | Phase 7        | `MockProvider`               |
| `TWILIO_*` or Saudi SMS gateway                  | Phase 3 OTP    | OTP logged to console in dev |
| Firebase service account (FCM)                   | Phase 11 push  | WebSocket only               |
| S3 / R2 bucket + keys                            | Phase 4 images | local disk driver            |

---

## 7. Immediate Next Step

Phase 0 executes now:

1. Scaffold the monorepo and CI.
2. Land `packages/tokens` with the approved palette and a passing contrast test suite.
3. Land `packages/contracts` (shared Zod schemas + types).
4. Provide `infra/docker-compose.yml` and `.env.example`.
5. Relocate the Android SDK and encode the Gradle workaround into the build scripts (Phase 10 prep).
