-- Driver role and courier accounts.
--
-- Purely additive. Nothing here drops, renames or rewrites an existing column,
-- so an existing deployment keeps every row it had: a courier with no account
-- is still exactly the reference record it was, now with `user_id` null and
-- `availability` at its default.
--
-- Note what this migration does NOT contain. `prisma migrate diff` wanted to
-- drop `orders_order_number_trgm`, `orders_ship_phone_idx`, `products_name_ar_trgm`,
-- `products_name_en_trgm` and `products_sku_trgm`, because those are pg_trgm
-- indexes created by raw SQL in 20260826000100 and Prisma's datamodel cannot see
-- them. They are load-bearing for search. Dropping them would have been a silent
-- performance regression dressed up as a schema tidy-up, so they are left alone.

-- CreateEnum
CREATE TYPE "DriverAvailability" AS ENUM ('offline', 'online', 'busy');

-- AlterEnum
ALTER TYPE "ActorRole" ADD VALUE IF NOT EXISTS 'driver';

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'driver';

-- AlterTable
ALTER TABLE "couriers"
  ADD COLUMN "user_id" UUID,
  ADD COLUMN "availability" "DriverAvailability" NOT NULL DEFAULT 'offline',
  ADD COLUMN "availability_changed_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_active_at" TIMESTAMPTZ(3);

-- CreateIndex
-- One account is one courier. Without this a second courier row could claim the
-- same login and `order.delivery.courierId === session.driverId` would stop being
-- a single answer.
CREATE UNIQUE INDEX "couriers_user_id_key" ON "couriers"("user_id");

-- CreateIndex
-- The dispatch query: who at this branch can take the next order.
CREATE INDEX "couriers_branch_id_availability_idx" ON "couriers"("branch_id", "availability");

-- AddForeignKey
-- SetNull, not Cascade: deleting the account must not delete the courier, or the
-- deliveries that name them would lose the person who carried them.
ALTER TABLE "couriers" ADD CONSTRAINT "couriers_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
