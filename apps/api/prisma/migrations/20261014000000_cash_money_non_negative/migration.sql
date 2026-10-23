-- Negative money is impossible in the cash tables too.
--
-- `20260826000100_constraints_and_indexes` set out the rule for every money
-- column the schema had at the time: the database, not the service, is the last
-- thing standing between a bug and a figure that cannot be true. The five
-- columns below arrived later, with driver earnings and cash settlement, and
-- were never given the same floor.
--
-- These are the columns a dispute is argued from. A negative `collected_amount`
-- would be a driver who took money out of the till at the door; a negative
-- `driver_earning` would be a delivery the driver paid the business to make; a
-- negative `total_amount` would be a settlement that owes money back to the
-- person who just handed over the notes. None of them is reachable through the
-- service today - every one is computed by `computeDeliveryEarning` or summed
-- from rows that are themselves non-negative - and that is exactly the argument
-- for writing it down here, where a later refactor cannot quietly undo it.
--
-- Zero stays legal throughout. A branch may configure no driver compensation at
-- all, a COD order may be fully discounted to nothing, and an employee may
-- close out a till that took no cash today.

-- A driver's pay for one leg, snapshotted at handover. Null until delivered.
ALTER TABLE "deliveries"
  ADD CONSTRAINT "deliveries_driver_earning_non_negative"
  CHECK ("driver_earning" IS NULL OR "driver_earning" >= 0);

-- Cash taken at the door. Null on a card order.
ALTER TABLE "deliveries"
  ADD CONSTRAINT "deliveries_cod_collected_non_negative"
  CHECK ("cod_collected_amount" IS NULL OR "cod_collected_amount" >= 0);

-- What the order said was owed, and what the driver actually took. They are
-- allowed to differ - that difference is the whole point of the reconciliation
-- screen - but neither may be negative.
ALTER TABLE "cod_collections"
  ADD CONSTRAINT "cod_collections_expected_non_negative"
  CHECK ("expected_amount" >= 0);

ALTER TABLE "cod_collections"
  ADD CONSTRAINT "cod_collections_collected_non_negative"
  CHECK ("collected_amount" >= 0);

-- The till count. `collection_count` is not money but travels with it, and a
-- settlement built from a negative number of collections is the same class of
-- impossible figure.
ALTER TABLE "cash_settlements"
  ADD CONSTRAINT "cash_settlements_total_non_negative"
  CHECK ("total_amount" >= 0);

ALTER TABLE "cash_settlements"
  ADD CONSTRAINT "cash_settlements_count_non_negative"
  CHECK ("collection_count" >= 0);
