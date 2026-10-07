-- Database-level guarantees that Prisma's schema language cannot express.
-- These are the last line of defence: even a bug in application code cannot
-- produce negative stock, negative money, or a total that does not add up.

-- ---------------------------------------------------------------- inventory

-- Negative stock is impossible, full stop.
ALTER TABLE "branch_products"
  ADD CONSTRAINT "branch_products_stock_non_negative"
  CHECK ("stock_quantity" >= 0);

ALTER TABLE "branch_products"
  ADD CONSTRAINT "branch_products_low_stock_non_negative"
  CHECK ("low_stock_threshold" >= 0);

-- A branch price override must be a valid non-negative amount when present.
ALTER TABLE "branch_products"
  ADD CONSTRAINT "branch_products_price_non_negative"
  CHECK ("price" IS NULL OR "price" >= 0);

-- The stock ledger must be self-consistent: after = before + delta, and a
-- movement that does nothing is not a movement.
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_arithmetic"
  CHECK ("quantity_after" = "quantity_before" + "delta");

ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_delta_non_zero"
  CHECK ("delta" <> 0);

ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_quantities_non_negative"
  CHECK ("quantity_before" >= 0 AND "quantity_after" >= 0);

-- ---------------------------------------------------------------- catalog

ALTER TABLE "products"
  ADD CONSTRAINT "products_base_price_non_negative"
  CHECK ("base_price" >= 0);

-- A strike-through price that is not higher than the real price is misleading.
ALTER TABLE "products"
  ADD CONSTRAINT "products_compare_at_price_higher"
  CHECK ("compare_at_price" IS NULL OR "compare_at_price" > "base_price");

ALTER TABLE "products"
  ADD CONSTRAINT "products_step_quantity_positive"
  CHECK ("step_quantity" >= 1);

ALTER TABLE "branches"
  ADD CONSTRAINT "branches_money_non_negative"
  CHECK (
    "delivery_fee" >= 0
    AND "minimum_order_amount" >= 0
    AND ("free_delivery_threshold" IS NULL OR "free_delivery_threshold" >= 0)
  );

ALTER TABLE "branches"
  ADD CONSTRAINT "branches_radius_positive"
  CHECK ("delivery_radius_meters" > 0);

ALTER TABLE "branches"
  ADD CONSTRAINT "branches_coordinates_valid"
  CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);

ALTER TABLE "branch_hours"
  ADD CONSTRAINT "branch_hours_day_of_week_range"
  CHECK ("day_of_week" BETWEEN 0 AND 6);

-- A category cannot be its own parent.
ALTER TABLE "categories"
  ADD CONSTRAINT "categories_no_self_parent"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- ---------------------------------------------------------------- addresses

ALTER TABLE "addresses"
  ADD CONSTRAINT "addresses_coordinates_valid"
  CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);

-- At most one default address per user, ignoring soft-deleted rows.
CREATE UNIQUE INDEX "addresses_one_default_per_user"
  ON "addresses" ("user_id")
  WHERE "is_default" = true AND "deleted_at" IS NULL;

-- ---------------------------------------------------------------- orders

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_money_non_negative"
  CHECK (
    "subtotal" >= 0
    AND "discount_amount" >= 0
    AND "taxable_amount" >= 0
    AND "vat_amount" >= 0
    AND "delivery_fee" >= 0
    AND "total" >= 0
  );

-- A discount can never exceed what is being discounted.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_discount_within_subtotal"
  CHECK ("discount_amount" <= "subtotal");

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_taxable_amount_arithmetic"
  CHECK ("taxable_amount" = "subtotal" - "discount_amount" + "delivery_fee");

-- The stored total must equal what the money engine would produce, for both the
-- VAT-inclusive and VAT-exclusive branches of the calculation.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_total_arithmetic"
  CHECK (
    ("prices_include_vat" = true AND "total" = "taxable_amount")
    OR ("prices_include_vat" = false AND "total" = "taxable_amount" + "vat_amount")
  );

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_vat_basis_points_range"
  CHECK ("vat_basis_points" BETWEEN 0 AND 10000);

-- A delivery order must carry an address snapshot; a pickup order must not.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_delivery_requires_address_snapshot"
  CHECK (
    "fulfillment_type" <> 'delivery'
    OR ("ship_street" IS NOT NULL AND "ship_city" IS NOT NULL AND "ship_recipient_phone" IS NOT NULL)
  );

-- Terminal timestamps must agree with the terminal status.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_delivered_at_matches_status"
  CHECK (("status" = 'delivered') = ("delivered_at" IS NOT NULL));

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_cancelled_at_matches_status"
  CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL));

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_quantity_positive"
  CHECK ("quantity" > 0);

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_money_non_negative"
  CHECK ("unit_price" >= 0 AND "line_total" >= 0);

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_line_total_arithmetic"
  CHECK ("line_total" = "unit_price" * "quantity");

-- A status event that changes nothing is noise in the audit trail.
ALTER TABLE "order_status_events"
  ADD CONSTRAINT "order_status_events_actually_changes"
  CHECK ("from_status" IS NULL OR "from_status" <> "to_status");

-- ---------------------------------------------------------------- cart

ALTER TABLE "cart_items"
  ADD CONSTRAINT "cart_items_quantity_positive"
  CHECK ("quantity" > 0);

-- ---------------------------------------------------------------- coupons

ALTER TABLE "coupons"
  ADD CONSTRAINT "coupons_window_ordered"
  CHECK ("ends_at" > "starts_at");

ALTER TABLE "coupons"
  ADD CONSTRAINT "coupons_discount_value_positive"
  CHECK ("discount_value" > 0);

-- A percentage discount is stored in basis points and cannot exceed 100%.
ALTER TABLE "coupons"
  ADD CONSTRAINT "coupons_percentage_within_bounds"
  CHECK ("discount_type" <> 'percentage' OR "discount_value" <= 10000);

ALTER TABLE "coupons"
  ADD CONSTRAINT "coupons_usage_within_limit"
  CHECK ("usage_limit" IS NULL OR "current_usage" <= "usage_limit");

ALTER TABLE "coupons"
  ADD CONSTRAINT "coupons_usage_non_negative"
  CHECK ("current_usage" >= 0 AND "min_order_amount" >= 0 AND "per_user_limit" >= 1);

ALTER TABLE "coupon_redemptions"
  ADD CONSTRAINT "coupon_redemptions_discount_non_negative"
  CHECK ("discount_amount" >= 0);

-- ---------------------------------------------------------------- payments

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_positive"
  CHECK ("amount" > 0);

ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_amount_positive"
  CHECK ("amount" > 0);

-- ---------------------------------------------------------------- identity

-- Every account needs at least one login identity.
ALTER TABLE "users"
  ADD CONSTRAINT "users_has_login_identity"
  CHECK ("phone" IS NOT NULL OR "email" IS NOT NULL);

-- Staff authenticate with email + password; both are mandatory for them.
ALTER TABLE "users"
  ADD CONSTRAINT "users_staff_require_email_and_password"
  CHECK (
    "role" = 'customer'
    OR ("email" IS NOT NULL AND "password_hash" IS NOT NULL)
  );

-- An employee is scoped to exactly one branch. Customers and admins are not.
ALTER TABLE "users"
  ADD CONSTRAINT "users_employee_requires_branch"
  CHECK (
    ("role" = 'employee' AND "branch_id" IS NOT NULL)
    OR ("role" <> 'employee' AND "branch_id" IS NULL)
  );

ALTER TABLE "users"
  ADD CONSTRAINT "users_failed_attempts_non_negative"
  CHECK ("failed_login_attempts" >= 0);

-- ---------------------------------------------------------------- search

-- Trigram indexes power fuzzy product search in Arabic and English.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "products_name_ar_trgm" ON "products" USING gin ("name_ar" gin_trgm_ops);
CREATE INDEX "products_name_en_trgm" ON "products" USING gin ("name_en" gin_trgm_ops);
CREATE INDEX "products_sku_trgm" ON "products" USING gin ("sku" gin_trgm_ops);

-- Employee dashboards search orders by number and recipient phone.
CREATE INDEX "orders_order_number_trgm" ON "orders" USING gin ("order_number" gin_trgm_ops);
CREATE INDEX "orders_ship_phone_idx" ON "orders" ("ship_recipient_phone");

-- The employee queue reads "active orders for my branch, oldest first" constantly.
CREATE INDEX "orders_active_by_branch"
  ON "orders" ("branch_id", "placed_at")
  WHERE "status" NOT IN ('delivered', 'cancelled');

-- Low-stock alerting scans only the rows that are actually low.
CREATE INDEX "branch_products_low_stock"
  ON "branch_products" ("branch_id", "product_id")
  WHERE "stock_quantity" <= "low_stock_threshold";

-- ---------------------------------------------------------------- order numbers

-- Human-facing order references are drawn from a sequence rather than counting
-- rows, so concurrent checkouts can never collide on a number.
CREATE SEQUENCE IF NOT EXISTS "order_number_seq" START WITH 1 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION "next_order_number"() RETURNS text AS $$
  SELECT 'JM-' || to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY') || '-' ||
         lpad(nextval('order_number_seq')::text, 6, '0');
$$ LANGUAGE sql VOLATILE;
