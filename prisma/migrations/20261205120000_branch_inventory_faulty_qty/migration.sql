-- Branch POS replacements: keep returned units in branch faulty stock (not sellable).
ALTER TABLE "erp_branch_inventory" ADD COLUMN IF NOT EXISTS "faulty_qty" DOUBLE PRECISION NOT NULL DEFAULT 0;
