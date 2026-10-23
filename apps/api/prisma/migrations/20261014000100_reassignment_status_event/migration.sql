-- A reassignment is a transition that leaves the status where it was.
--
-- `order_status_events_actually_changes` was written before the driver leg
-- existed, when every transition moved the order to a different status and a
-- self-transition could only be noise. `reassign_courier` broke that
-- assumption: it is legal from `courier_assigned` and its `to` is
-- `courier_assigned`, because what changes is who is carrying the order, not
-- where the order is. The constraint refused the audit event, the whole
-- transaction rolled back, and taking an unanswered assignment off a driver -
-- the single most common reassignment there is - failed with a 500.
--
-- The constraint is not dropped, because what it was protecting is real: an
-- event that records nothing is worse than no event. It is narrowed to say so
-- exactly. A self-transition is permitted only when it carries a note, which
-- for a reassignment is the reason the dispatcher was required to type. A bare
-- self-event that explains nothing is still refused.
ALTER TABLE "order_status_events"
  DROP CONSTRAINT "order_status_events_actually_changes";

ALTER TABLE "order_status_events"
  ADD CONSTRAINT "order_status_events_actually_changes"
  CHECK (
    "from_status" IS NULL
    OR "from_status" <> "to_status"
    OR "note" IS NOT NULL
  );
