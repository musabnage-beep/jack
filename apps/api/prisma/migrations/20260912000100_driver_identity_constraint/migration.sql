-- Make room in the identity constraints for a role that signs in with a phone.
--
-- `users_staff_require_email_and_password` was written when every non-customer
-- was staff, so it read "customer, or else email and password". A driver is
-- neither: they authenticate with an OTP to the number on their courier record,
-- exactly as a customer does, and there is no email or password to demand.
--
-- The constraint is replaced rather than relaxed. Drivers are not simply exempt;
-- they get their own clause, and it is stricter than a hole would have been:
--
--   * a driver MUST have a phone - it is the only thing they can sign in with,
--     so an account without one could never be used and should not exist;
--   * a driver MUST NOT have a password hash. This is the part worth having in
--     the database rather than only in the service. `staffLogin` refuses any
--     account whose `password_hash` is null, so as long as this holds, no driver
--     account can ever be used to reach the staff login path - regardless of what
--     some future code does. The guarantee stops depending on anyone remembering.
--
-- Employees and admins are unchanged, and so is every existing row: this is a
-- pure widening for `driver`, a role that had no rows before this deployment.
--
-- `users_employee_requires_branch` is deliberately left alone. It already reads
-- "employee with a branch, or non-employee with none", which is exactly right
-- for a driver: their branch lives on the courier record, and putting one here
-- would grant them branch authority in every staff scope check.

ALTER TABLE "users" DROP CONSTRAINT "users_staff_require_email_and_password";

ALTER TABLE "users"
  ADD CONSTRAINT "users_login_identity_matches_role"
  CHECK (
    "role" = 'customer'
    OR ("role" = 'driver' AND "phone" IS NOT NULL AND "password_hash" IS NULL)
    OR ("role" IN ('employee', 'admin') AND "email" IS NOT NULL AND "password_hash" IS NOT NULL)
  );
