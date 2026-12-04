ALTER TABLE "transactions" ADD COLUMN "merchant_key" text;--> statement-breakpoint
CREATE INDEX "idx_transactions_workspace_merchant" ON "transactions" USING btree ("workspace_id","merchant_key");