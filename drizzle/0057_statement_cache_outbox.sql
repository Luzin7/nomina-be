CREATE TABLE "statement_cache_invalidations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "statement_cache_invalidations" ADD CONSTRAINT "statement_cache_invalidations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_statement_cache_invalidations_workspace_created" ON "statement_cache_invalidations" USING btree ("workspace_id","created_at");