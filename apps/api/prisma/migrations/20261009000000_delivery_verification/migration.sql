-- Delivery verification and proof of handover.
--
-- Seven columns on `deliveries`, all nullable or defaulted, so nothing is
-- backfilled and no existing row changes meaning. A delivery that completed
-- before this shipped has no code and no proof, which reads correctly as "this
-- one was closed out before we asked" rather than as a verification that failed.
--
-- One thing is deliberately NOT here: a migration flipping already-delivered cash
-- orders back off `paid`. The transition stops asserting settlement from now on,
-- because handing over a bag and the branch having the money are two events; but
-- the rows written under the old rule are the only record those orders have, and
-- rewriting history to match a new policy would turn a change of behaviour into a
-- loss of data. The old orders keep what they were told.

-- AlterTable
ALTER TABLE "deliveries"
  ADD COLUMN "verification_code" VARCHAR(8),
  ADD COLUMN "verification_issued_at" TIMESTAMPTZ(3),
  ADD COLUMN "verification_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN "verification_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "verified_at" TIMESTAMPTZ(3),
  ADD COLUMN "proof_latitude" DOUBLE PRECISION,
  ADD COLUMN "proof_longitude" DOUBLE PRECISION;
