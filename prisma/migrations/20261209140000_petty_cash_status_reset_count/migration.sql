ALTER TABLE "erp_petty_cash_allocations" ADD COLUMN IF NOT EXISTS "status_reset_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_petty_cash_receipts" ADD COLUMN IF NOT EXISTS "status_reset_count" INTEGER NOT NULL DEFAULT 0;
