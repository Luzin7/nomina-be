ALTER TABLE "transactions" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "affects_balance" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_transactions_workspace_account_external_id" ON "transactions" USING btree ("workspace_id","account_id","external_id") WHERE "transactions"."external_id" IS NOT NULL;