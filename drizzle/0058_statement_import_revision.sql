CREATE TABLE "statement_import_revisions" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"revision" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "statement_import_revisions" ADD CONSTRAINT "statement_import_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;