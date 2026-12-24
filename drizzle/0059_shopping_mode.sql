CREATE TABLE "shopping_checkouts" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trip_id" text NOT NULL,
	"client_checkout_id" text NOT NULL,
	"payload_hash" text NOT NULL,
	"transaction_id" text NOT NULL,
	"account_id" text NOT NULL,
	"purchased_at" timestamp with time zone NOT NULL,
	"items_sum_cents" bigint NOT NULL,
	"total_paid_cents" bigint NOT NULL,
	"adjustment_cents" bigint NOT NULL,
	"created_by" text,
	CONSTRAINT "shopping_checkouts_transaction_id_unique" UNIQUE("transaction_id"),
	CONSTRAINT "uq_shopping_checkouts_client" UNIQUE("workspace_id","client_checkout_id"),
	CONSTRAINT "chk_shopping_checkouts_total" CHECK ("shopping_checkouts"."total_paid_cents" > 0 AND "shopping_checkouts"."items_sum_cents" >= 0 AND "shopping_checkouts"."adjustment_cents" = "shopping_checkouts"."total_paid_cents" - "shopping_checkouts"."items_sum_cents")
);
--> statement-breakpoint
CREATE TABLE "shopping_items" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checkout_id" text NOT NULL,
	"product_id" text,
	"name_snapshot" text NOT NULL,
	"category_id_snapshot" text NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"unit" text NOT NULL,
	"unit_price_cents" bigint,
	"line_total_cents" bigint,
	CONSTRAINT "chk_shopping_items_quantity" CHECK ("shopping_items"."quantity_milli" > 0),
	CONSTRAINT "chk_shopping_items_unit" CHECK ("shopping_items"."unit" in ('un','kg','g','L','mL','pct','cx','dz'))
);
--> statement-breakpoint
CREATE TABLE "shopping_missing_dismissals" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"month_key" text NOT NULL,
	"product_id" text NOT NULL,
	CONSTRAINT "uq_shopping_missing_product" UNIQUE("workspace_id","month_key","product_id"),
	CONSTRAINT "chk_shopping_dismissals_month" CHECK ("shopping_missing_dismissals"."month_key" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "shopping_products" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"normalized_name" text NOT NULL,
	"display_name" text NOT NULL,
	"default_category_id" text,
	"last_unit" text NOT NULL,
	"last_unit_price_cents" bigint,
	"last_purchased_at" timestamp with time zone,
	"gtin" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_shopping_products_name" UNIQUE("workspace_id","normalized_name"),
	CONSTRAINT "chk_shopping_products_unit" CHECK ("shopping_products"."last_unit" in ('un','kg','g','L','mL','pct','cx','dz'))
);
--> statement-breakpoint
CREATE TABLE "shopping_trips" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"month_key" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"created_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_shopping_trips_month" UNIQUE("workspace_id","month_key"),
	CONSTRAINT "chk_shopping_trips_month" CHECK ("shopping_trips"."month_key" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_shopping_trips_status" CHECK ("shopping_trips"."status" in ('OPEN','CLOSED'))
);
--> statement-breakpoint
ALTER TABLE "shopping_checkouts" ADD CONSTRAINT "shopping_checkouts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_checkouts" ADD CONSTRAINT "shopping_checkouts_trip_id_shopping_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."shopping_trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_checkouts" ADD CONSTRAINT "shopping_checkouts_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_checkouts" ADD CONSTRAINT "shopping_checkouts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_checkouts" ADD CONSTRAINT "shopping_checkouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_checkout_id_shopping_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "public"."shopping_checkouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_product_id_shopping_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."shopping_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_category_id_snapshot_categories_id_fk" FOREIGN KEY ("category_id_snapshot") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_missing_dismissals" ADD CONSTRAINT "shopping_missing_dismissals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_missing_dismissals" ADD CONSTRAINT "shopping_missing_dismissals_product_id_shopping_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."shopping_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_products" ADD CONSTRAINT "shopping_products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_products" ADD CONSTRAINT "shopping_products_default_category_id_categories_id_fk" FOREIGN KEY ("default_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_trips" ADD CONSTRAINT "shopping_trips_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_trips" ADD CONSTRAINT "shopping_trips_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_shopping_checkouts_trip" ON "shopping_checkouts" USING btree ("trip_id","purchased_at");--> statement-breakpoint
CREATE INDEX "idx_shopping_items_checkout" ON "shopping_items" USING btree ("checkout_id");--> statement-breakpoint
CREATE INDEX "idx_shopping_items_product" ON "shopping_items" USING btree ("workspace_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_shopping_products_gtin" ON "shopping_products" USING btree ("workspace_id","gtin") WHERE "shopping_products"."gtin" IS NOT NULL;