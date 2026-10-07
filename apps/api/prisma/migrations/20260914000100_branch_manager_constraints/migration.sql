-- Branch manager role, part 2 of 2: the two identity constraints.
--
-- Both are replaced rather than dropped. A branch manager is not exempt from
-- either rule; it is added to the clause it belongs in, and each clause stays
-- as strict for the roles already named as it was before.
--
-- Every existing row satisfies both new constraints unchanged, because
-- `branch_manager` had no rows when 20260914000000 committed. This is a pure
-- widening: nothing is dropped, nothing is backfilled, nothing is deleted.
--
-- If either ALTER fails, it fails before the constraint is gone, because
-- PostgreSQL validates ADD CONSTRAINT against the whole table inside this
-- transaction and rolls the DROP back with it.

-- 1. Login identity.
--
-- A branch manager signs in exactly as an employee and an admin do: with an
-- email and a password. It is therefore added to that clause and not given one
-- of its own. The `driver` clause is untouched and stays the strict one - a
-- driver must have a phone and must NOT have a password hash, which is what
-- keeps a driver account off the staff login path no matter what the service
-- layer does.
ALTER TABLE "users" DROP CONSTRAINT "users_login_identity_matches_role";

ALTER TABLE "users"
  ADD CONSTRAINT "users_login_identity_matches_role"
  CHECK (
    "role" = 'customer'
    OR ("role" = 'driver' AND "phone" IS NOT NULL AND "password_hash" IS NULL)
    OR (
      "role" IN ('employee', 'branch_manager', 'admin')
      AND "email" IS NOT NULL
      AND "password_hash" IS NOT NULL
    )
  );

-- 2. Branch scoping.
--
-- This is the one that matters for multi-branch isolation, and it is why the
-- rule is in the database at all rather than only in `branch-scope.ts`.
--
--   * branch staff - employee, branch_manager - MUST have a branch. Their entire
--     authority is "my branch", so one with `branch_id` null would either see
--     nothing or, if some future code read null as "unscoped", see everything.
--     The database refuses to store the ambiguous row.
--   * everyone else - customer, admin, driver - MUST NOT have one. An admin with
--     a branch would imply a limit that nothing enforces. A driver with one would
--     be handed employee reach over that branch's orders, products and staff by
--     every helper that reads `RequestUser.branchId`; a driver's branch belongs
--     on their courier record and nowhere else.
--
-- The constraint is renamed because it no longer describes only employees.
ALTER TABLE "users" DROP CONSTRAINT "users_employee_requires_branch";

ALTER TABLE "users"
  ADD CONSTRAINT "users_branch_scope_matches_role"
  CHECK (
    ("role" IN ('employee', 'branch_manager') AND "branch_id" IS NOT NULL)
    OR ("role" NOT IN ('employee', 'branch_manager') AND "branch_id" IS NULL)
  );
