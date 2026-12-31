CREATE TABLE "document_guest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"user_id" text,
	"token_digest" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_guest_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "guest_invitation_or_grant" CHECK (("document_guest"."user_id" is null) <> ("document_guest"."token_digest" is null))
);
--> statement-breakpoint
ALTER TABLE "document_guest" ADD CONSTRAINT "document_guest_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_guest" ADD CONSTRAINT "document_guest_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_document_user" ON "document_guest" USING btree ("document_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_document_pending" ON "document_guest" USING btree ("document_id") WHERE "document_guest"."user_id" is null;