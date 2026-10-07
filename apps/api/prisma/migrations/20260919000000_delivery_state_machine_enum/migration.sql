-- Two new order statuses for the delivery state machine.
--
-- This migration contains nothing but the enum values, and that separation is
-- not stylistic. PostgreSQL refuses to *use* an enum value added in the same
-- transaction that added it, and Prisma runs each migration file in one
-- transaction. Any DDL or DML in this file that referenced 'driver_accepted' or
-- 'arrived' - a partial index, a backfill, a CHECK constraint - would fail with
-- "unsafe use of new value of enum type". The columns that need them live in
-- 20260919000100, which runs afterwards in a transaction of its own.
--
-- Purely additive. No existing row changes status, and every order in flight
-- when this is applied continues along exactly the path it was already on:
-- 'driver_accepted' is only ever reached by a driver accepting in the app, and
-- 'arrived' by one tapping a button that did not exist before.

-- AlterEnum
-- Positioned rather than appended, so `ORDER BY status` and any future range
-- comparison read in lifecycle order rather than in the order features shipped.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'driver_accepted' AFTER 'courier_assigned';

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'arrived' AFTER 'out_for_delivery';
