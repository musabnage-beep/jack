-- One new order status: the driver standing at the branch counter, empty-handed.
--
-- This migration contains nothing but the enum value, and that separation is not
-- stylistic. PostgreSQL refuses to *use* an enum value added in the same
-- transaction that added it, and Prisma runs each migration file in one
-- transaction. Any DDL or DML in this file that referenced 'driver_at_store' - a
-- partial index, a backfill, a CHECK constraint - would fail with "unsafe use of
-- new value of enum type". The column that accompanies it lives in
-- 20260920000100, which runs afterwards in a transaction of its own.
--
-- Purely additive. No existing row changes status, and every order in flight when
-- this is applied continues along exactly the path it was already on:
-- 'driver_at_store' is only ever reached by a driver tapping a button that did
-- not exist before, and staff keep their shortcut straight to 'picked_up' from
-- 'driver_accepted', so a rider mid-collection is not stranded by the deploy.

-- AlterEnum
-- Positioned rather than appended, so `ORDER BY status` and any future range
-- comparison read in lifecycle order rather than in the order features shipped.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'driver_at_store' AFTER 'driver_accepted';
