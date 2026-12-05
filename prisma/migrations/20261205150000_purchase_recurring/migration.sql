ALTER TABLE "erp_purchase_ledger"
  ADD COLUMN IF NOT EXISTS "recurring_id" TEXT,
  ADD COLUMN IF NOT EXISTS "recurring_period" TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS "erp_purchase_ledger_recurring_id_recurring_period_idx"
  ON "erp_purchase_ledger" ("recurring_id", "recurring_period");

CREATE TABLE IF NOT EXISTS "erp_purchase_recurring" (
  "id" TEXT NOT NULL,
  "purchase_scope_id" TEXT NOT NULL DEFAULT 'P1',
  "name" TEXT NOT NULL,
  "link_mode" TEXT NOT NULL DEFAULT 'general',
  "project_name" TEXT NOT NULL DEFAULT '',
  "supplier_id" TEXT,
  "supplier_name" TEXT NOT NULL DEFAULT '',
  "product_name" TEXT NOT NULL DEFAULT '',
  "transaction_type" TEXT NOT NULL DEFAULT 'expense',
  "category" TEXT NOT NULL DEFAULT 'expense',
  "total_amount" DOUBLE PRECISION NOT NULL,
  "day_of_month" INTEGER NOT NULL DEFAULT 1,
  "notes" TEXT NOT NULL DEFAULT '',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_by" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "erp_purchase_recurring_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "erp_purchase_recurring_purchase_scope_id_active_idx"
  ON "erp_purchase_recurring" ("purchase_scope_id", "active");
