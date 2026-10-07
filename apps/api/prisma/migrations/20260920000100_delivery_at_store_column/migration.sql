-- When the driver reached the branch counter.
--
-- Runs after 20260920000000, which added 'driver_at_store' to the OrderStatus
-- enum in a transaction of its own. Nothing here references that value, but the
-- split is what makes it safe for a later migration to.
--
-- Nullable, so existing rows need no backfill: a delivery collected before this
-- shipped simply has no at_store_at, which reads correctly as "we never recorded
-- when the rider turned up" rather than as "they arrived at the epoch". Anything
-- reporting on the store's handover time must therefore treat a NULL as absent
-- data and not as a zero-minute wait.

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN "at_store_at" TIMESTAMPTZ(3);
