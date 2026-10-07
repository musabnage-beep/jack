-- Branch manager role, part 1 of 2: the enum values only.
--
-- Purely additive. No table is touched, no row is rewritten, and no existing
-- value is renamed or removed, so every account that exists keeps the role it
-- had. `branch_manager` has no rows at the moment this runs.
--
-- Why this is a migration of its own, and not the first half of the next one.
-- PostgreSQL refuses to *use* an enum value that was added by the same
-- transaction ("unsafe use of new value of enum type"). Prisma wraps each
-- migration file in a transaction, so the CHECK constraints that name
-- 'branch_manager' cannot live here. They are in 20260914000100, which runs in
-- a later transaction and can therefore see the value committed below.

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'branch_manager';

-- AlterEnum
-- The audit trail records who made a transition, so it needs the role too.
-- Without it a branch manager's cancellation would be filed as an employee's.
ALTER TYPE "ActorRole" ADD VALUE IF NOT EXISTS 'branch_manager';
