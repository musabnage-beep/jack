-- Columns behind the delivery state machine and the assignment push.
--
-- Runs after 20260919000000, which added 'driver_accepted' and 'arrived' to the
-- OrderStatus enum in a transaction of its own. Nothing here references those
-- values, but the split is what makes it safe for a later migration to.
--
-- All four delivery columns are nullable or defaulted, so existing rows need no
-- backfill: an order that was assigned before this shipped simply has no
-- accepted_at, which reads correctly as "we never recorded an acknowledgement".

-- AlterTable
ALTER TABLE "deliveries"
  ADD COLUMN "accepted_at" TIMESTAMPTZ(3),
  ADD COLUMN "arrived_at" TIMESTAMPTZ(3),
  ADD COLUMN "decline_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_decline_reason" VARCHAR(300);

-- AlterTable
-- The dedupe key is how a duplicate assignment notification is prevented. Two
-- API instances racing to notify the same driver about the same order both
-- attempt the insert; the unique index means exactly one succeeds and the other
-- reads P2002 as "already sent". Nullable because notifications raised by other
-- paths have nothing to deduplicate against, and NULLs do not collide in a
-- Postgres unique index.
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" VARCHAR(200);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");
