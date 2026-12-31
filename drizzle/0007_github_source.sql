CREATE TABLE "github_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"identity" text NOT NULL,
	"identity_lookup" text GENERATED ALWAYS AS (case when left("identity", 4) = 'ed1:' then split_part("identity", ':', 2) end) STORED,
	"repository" text NOT NULL,
	"commit_sha" text NOT NULL,
	"blob_sha" text NOT NULL,
	CONSTRAINT "github_source_document_id_unique" UNIQUE("document_id"),
	CONSTRAINT "github_source_identity_lookup_unique" UNIQUE("identity_lookup")
);
--> statement-breakpoint
ALTER TABLE "github_source" ADD CONSTRAINT "github_source_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;