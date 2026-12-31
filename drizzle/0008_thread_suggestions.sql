ALTER TABLE "comment_thread" ADD COLUMN "suggestion" text;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD COLUMN "decision" text;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_suggestion_state" CHECK (("comment_thread"."decision" IS NULL OR ("comment_thread"."suggestion" IS NOT NULL AND "comment_thread"."decision" IN ('approved', 'dismissed')))
          AND ("comment_thread"."suggestion" IS NULL OR "comment_thread"."resolved" = ("comment_thread"."decision" IS NOT NULL)));