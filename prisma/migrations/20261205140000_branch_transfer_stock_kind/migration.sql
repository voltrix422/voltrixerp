-- Distinguish sellable vs faulty branch transfers.
ALTER TABLE "erp_branch_inventory_transfers"
  ADD COLUMN IF NOT EXISTS "stock_kind" TEXT NOT NULL DEFAULT 'sellable';
