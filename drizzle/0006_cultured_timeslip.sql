CREATE TYPE "public"."email_kind" AS ENUM('agent_reply', 'refund_paid', 'refund_rejected', 'refund_failed');--> statement-breakpoint
CREATE TYPE "public"."email_status" AS ENUM('pending', 'sent', 'failed');--> statement-breakpoint
CREATE TABLE "emails" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" "email_kind" NOT NULL,
	"complaint_id" uuid,
	"refund_id" uuid,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" "email_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "emails_pkey" PRIMARY KEY("id"),
	CONSTRAINT "emails_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "emails_attempts_nonnegative" CHECK ("emails"."attempts" >= 0),
	CONSTRAINT "emails_sent_at_matches_status" CHECK (("emails"."status" = 'sent') = ("emails"."sent_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "public"."complaints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emails_pending_created_at_idx" ON "emails" USING btree ("created_at","id") WHERE "emails"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "emails_complaint_id_idx" ON "emails" USING btree ("complaint_id");