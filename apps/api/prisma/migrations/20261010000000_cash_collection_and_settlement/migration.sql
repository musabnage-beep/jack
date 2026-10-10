-- Driver earnings, cash collection and settlement.
--
-- Two new tables and one new column. Nothing existing is rewritten, and that is a
-- decision rather than an oversight: cash collected before this shipped was
-- recorded only as `deliveries.cod_collected_amount` and has already been
-- reconciled by whatever the branches were doing on paper. Backfilling it as
-- `collected` would put years of long-settled money back on the outstanding list
-- the morning this deploys, and a branch manager cannot tell a synthetic debt from
-- a real one. Collections start from now.
--
-- `settlement_id` is ON DELETE SET NULL while the collection's own order is
-- ON DELETE CASCADE. The asymmetry is the point. Deleting an order takes its cash
-- record with it, because a collection is a fact about an order and an orphan is a
-- figure nobody can trace. A settlement, though, outlives any individual
-- collection: it is the record that an employee counted a total at a till, and it
-- stays true even if a row that fed it later goes away.

-- CreateEnum
CREATE TYPE "CodCollectionStatus" AS ENUM ('collected', 'settled', 'voided');

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN "driver_earning" INTEGER;

-- CreateTable
CREATE TABLE "cash_settlements" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "courier_id" UUID NOT NULL,
    "total_amount" INTEGER NOT NULL,
    "collection_count" INTEGER NOT NULL,
    "settled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_by_id" UUID,
    "reference" VARCHAR(120),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_collections" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "courier_id" UUID NOT NULL,
    "status" "CodCollectionStatus" NOT NULL DEFAULT 'collected',
    "expected_amount" INTEGER NOT NULL,
    "collected_amount" INTEGER NOT NULL,
    "collected_at" TIMESTAMPTZ(3) NOT NULL,
    "settlement_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "void_reason" VARCHAR(300),
    "voided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cod_collections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_settlements_branch_id_settled_at_idx" ON "cash_settlements"("branch_id", "settled_at");

-- CreateIndex
CREATE INDEX "cash_settlements_courier_id_settled_at_idx" ON "cash_settlements"("courier_id", "settled_at");

-- The constraint that makes a collection un-duplicatable. One order can owe cash
-- once, so a retried or doubly-tapped delivery cannot produce two claims on the
-- same notes even if both transactions somehow reached this table.
-- CreateIndex
CREATE UNIQUE INDEX "cod_collections_order_id_key" ON "cod_collections"("order_id");

-- CreateIndex
CREATE INDEX "cod_collections_branch_id_status_collected_at_idx" ON "cod_collections"("branch_id", "status", "collected_at");

-- CreateIndex
CREATE INDEX "cod_collections_courier_id_status_idx" ON "cod_collections"("courier_id", "status");

-- AddForeignKey
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "couriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_settled_by_id_fkey" FOREIGN KEY ("settled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_collections" ADD CONSTRAINT "cod_collections_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_collections" ADD CONSTRAINT "cod_collections_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_collections" ADD CONSTRAINT "cod_collections_courier_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "couriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_collections" ADD CONSTRAINT "cod_collections_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "cash_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_collections" ADD CONSTRAINT "cod_collections_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The two compensation dials, inserted rather than hardcoded. The values below
-- reproduce exactly what the code falls back to when a row is missing - the whole
-- delivery fee the branch already charges, and no flat component - so this
-- migration changes nobody's pay. It exists so an administrator has something to
-- edit, which is the entire requirement: the amount is business configuration and
-- must never be a constant in a source file.
INSERT INTO "settings" ("key", "value", "description", "is_public", "updated_at")
VALUES
  (
    'driver.per_delivery_fee',
    '0'::jsonb,
    'Flat halalas paid to a driver for each completed delivery, whatever the order was worth.',
    false,
    CURRENT_TIMESTAMP
  ),
  (
    'driver.delivery_fee_share_basis_points',
    '10000'::jsonb,
    'The driver''s share of the delivery fee the customer paid, in basis points (10000 = the whole fee).',
    false,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("key") DO NOTHING;
