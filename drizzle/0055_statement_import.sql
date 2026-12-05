CREATE TABLE "statement_import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"actor_id" text,
	"file_hash" text NOT NULL,
	"bank" text NOT NULL,
	"status" text DEFAULT 'preview' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_statement_import_batch_account" UNIQUE("id","account_id"),
	CONSTRAINT "chk_statement_import_batch_bank" CHECK ("statement_import_batches"."bank" IN ('inter', 'nubank')),
	CONSTRAINT "chk_statement_import_batch_status" CHECK ("statement_import_batches"."status" IN ('preview', 'committed', 'cancelled', 'expired', 'rolled_back'))
);
--> statement-breakpoint
CREATE TABLE "statement_import_rows" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"account_id" text NOT NULL,
	"row_number" integer NOT NULL,
	"date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"description" text NOT NULL,
	"source_key" text,
	"transaction_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "chk_statement_import_row_number" CHECK ("statement_import_rows"."row_number" > 0),
	CONSTRAINT "chk_statement_import_row_status" CHECK ("statement_import_rows"."status" IN ('pending', 'committed', 'skipped', 'released'))
);
--> statement-breakpoint
ALTER TABLE "statement_import_batches" ADD CONSTRAINT "statement_import_batches_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import_batches" ADD CONSTRAINT "statement_import_batches_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "statement_import_rows_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "fk_statement_import_row_batch_account" FOREIGN KEY ("batch_id","account_id") REFERENCES "public"."statement_import_batches"("id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_statement_import_active_file" ON "statement_import_batches" USING btree ("account_id","file_hash") WHERE "statement_import_batches"."status" IN ('preview', 'committed');--> statement-breakpoint
CREATE INDEX "idx_statement_import_account_created" ON "statement_import_batches" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "ux_statement_import_row_number" ON "statement_import_rows" USING btree ("batch_id","row_number");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_statement_import_active_source" ON "statement_import_rows" USING btree ("account_id","source_key") WHERE "statement_import_rows"."status" = 'committed' AND "statement_import_rows"."source_key" IS NOT NULL;