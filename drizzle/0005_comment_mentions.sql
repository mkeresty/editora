ALTER TABLE "comment_message" ADD COLUMN "mentioned_user_id" text;--> statement-breakpoint
ALTER TABLE "comment_message" ADD COLUMN "mention_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comment_message" ADD CONSTRAINT "comment_message_mentioned_user_id_user_id_fk" FOREIGN KEY ("mentioned_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_message_recipient_idx" ON "comment_message" USING btree ("mentioned_user_id","created_at");