ALTER TABLE "erp_orders" ADD COLUMN IF NOT EXISTS "return_refund_proof_urls" JSONB NOT NULL DEFAULT '[]';
