ALTER TABLE "document" ALTER COLUMN "title" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "document" ALTER COLUMN "content_md" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "email_lookup" text GENERATED ALWAYS AS (case when left("email", 4) = 'ed1:' then split_part("email", ':', 2) end) STORED;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "slug_lookup" text GENERATED ALWAYS AS (case when left("slug", 4) = 'ed1:' then split_part("slug", ':', 2) end) STORED;--> statement-breakpoint
ALTER TABLE "workspace_invite" ADD COLUMN "token_lookup" text GENERATED ALWAYS AS (case when left("token", 4) = 'ed1:' then split_part("token", ':', 2) end) STORED;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_email_lookup_unique" UNIQUE("email_lookup");--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_slug_lookup_unique" UNIQUE("slug_lookup");--> statement-breakpoint
ALTER TABLE "workspace_invite" ADD CONSTRAINT "workspace_invite_token_lookup_unique" UNIQUE("token_lookup");