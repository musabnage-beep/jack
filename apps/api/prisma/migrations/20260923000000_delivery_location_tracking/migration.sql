-- Live driver location.
--
-- Two additions that answer two different questions and are deliberately not the
-- same storage. The five columns on `deliveries` answer "where is my order right
-- now", which a customer's open map asks every few seconds; they are overwritten
-- in place so that read is one row and never a sort. `delivery_locations` is the
-- trail, which answers "did the driver ever reach my street" days later, and is
-- append-only and swept on a retention window.
--
-- Every column is nullable and every row is new, so nothing needs backfilling. A
-- delivery that completed before this shipped has no last position, which reads
-- correctly as "we never tracked this one" rather than as a driver parked at
-- latitude zero off the coast of Ghana.

-- AlterTable
ALTER TABLE "deliveries"
  ADD COLUMN "last_latitude" DOUBLE PRECISION,
  ADD COLUMN "last_longitude" DOUBLE PRECISION,
  ADD COLUMN "last_heading" DOUBLE PRECISION,
  ADD COLUMN "last_speed" DOUBLE PRECISION,
  ADD COLUMN "last_location_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "delivery_locations" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_id" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "speed" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_locations_pkey" PRIMARY KEY ("id")
);

-- One reading per instant per delivery. This is what makes a retried upload
-- write the same trail rather than a doubled one: the ingest inserts the whole
-- batch and lets the constraint discard what it has already seen, so a client
-- that lost a response may simply send the batch again.
-- CreateIndex
CREATE UNIQUE INDEX "delivery_locations_delivery_id_recorded_at_key"
  ON "delivery_locations"("delivery_id", "recorded_at");

-- The trail for one delivery, newest first.
-- CreateIndex
CREATE INDEX "delivery_locations_delivery_id_recorded_at_idx"
  ON "delivery_locations"("delivery_id", "recorded_at" DESC);

-- The retention sweep, which scans by age across every delivery and would
-- otherwise be a full scan of the largest table in the schema.
-- CreateIndex
CREATE INDEX "delivery_locations_recorded_at_idx" ON "delivery_locations"("recorded_at");

-- AddForeignKey
ALTER TABLE "delivery_locations" ADD CONSTRAINT "delivery_locations_delivery_id_fkey"
  FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_locations" ADD CONSTRAINT "delivery_locations_courier_id_fkey"
  FOREIGN KEY ("courier_id") REFERENCES "couriers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
