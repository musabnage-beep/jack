-- Driver problem reports.
--
-- One table, two enums, and nothing altered. In particular nothing on `orders` or
-- `deliveries` changes, which is the whole shape of this feature: a driver saying
-- "العميل لا يرد" is a message to a human, not a state transition, and a schema
-- that gave the report a foothold on the order is a schema in which somebody
-- eventually wires an automatic cancellation to it.
--
-- `open_key` carries the duplicate rule. It holds `order:courier:type` while the
-- report is unresolved and NULL once it closes, under a plain UNIQUE index -
-- Postgres permits unlimited NULLs there, so one driver cannot have two open
-- reports of one kind on one order, while the same address being wrong again next
-- week is a new report rather than a rejected one. A UNIQUE over the three
-- columns themselves would have forbidden the second report, and a partial index
-- would have been invisible to the schema file.
--
-- `courier_id` is ON DELETE RESTRICT while `order_id` and `branch_id` cascade.
-- Deleting an order takes its reports with it, because a report is a fact about an
-- order. A courier cannot be hard-deleted out from under one: the only question
-- these rows exist to answer is who said what, and a complaint from nobody
-- answers nothing. Couriers are soft-deleted in this system anyway.

-- CreateEnum
CREATE TYPE "DeliveryIssueType" AS ENUM ('customer_unreachable', 'wrong_address', 'customer_postponed', 'store_delayed', 'delivery_attempt_failed', 'order_problem', 'other');

-- CreateEnum
CREATE TYPE "DeliveryIssueStatus" AS ENUM ('open', 'acknowledged', 'resolved');

-- CreateTable
CREATE TABLE "delivery_issues" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "courier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "type" "DeliveryIssueType" NOT NULL,
    "note" VARCHAR(500),
    "status" "DeliveryIssueStatus" NOT NULL DEFAULT 'open',
    "open_key" VARCHAR(200),
    "handled_by_id" UUID,
    "resolution" VARCHAR(500),
    "acknowledged_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "delivery_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "delivery_issues_open_key_key" ON "delivery_issues"("open_key");

-- CreateIndex
CREATE INDEX "delivery_issues_branch_id_status_created_at_idx" ON "delivery_issues"("branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "delivery_issues_order_id_created_at_idx" ON "delivery_issues"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "delivery_issues_courier_id_created_at_idx" ON "delivery_issues"("courier_id", "created_at");

-- AddForeignKey
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "couriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Support channels the Driver App reads.
--
-- Seeded as NULL rather than as a plausible number. Every app renders only the
-- channels that came back, so a store that has configured nothing shows "لا توجد
-- قناة دعم مُعدّة" - which is true, and sends the driver to phone the branch. A
-- placeholder would send them to wait for an answer from a number that rings
-- nowhere.
INSERT INTO "settings" ("key", "value", "description", "is_public", "updated_at")
VALUES
  ('support.whatsapp', 'null'::jsonb, 'WhatsApp number for support, in international form. Null disables the button.', true, CURRENT_TIMESTAMP),
  ('support.hours_ar', 'null'::jsonb, 'Support hours as Arabic free text. Null hides the line.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
