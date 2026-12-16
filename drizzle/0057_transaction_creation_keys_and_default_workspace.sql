CREATE TABLE "transaction_creation_keys" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transaction_creation_keys" ADD CONSTRAINT "transaction_creation_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_wu_user_default_true" ON "workspace_users" USING btree ("user_id") WHERE "workspace_users"."is_default" = true;