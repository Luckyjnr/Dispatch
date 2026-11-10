CREATE TYPE "public"."slack_notification_kind" AS ENUM('approval_needed', 'refund_approved', 'refund_rejected', 'payment_failed');--> statement-breakpoint
CREATE TYPE "public"."slack_notification_status" AS ENUM('pending', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "slack_notifications" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" "slack_notification_kind" NOT NULL,
	"refund_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "slack_notification_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "slack_notifications_pkey" PRIMARY KEY("id"),
	CONSTRAINT "slack_notifications_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "slack_notifications_attempts_nonnegative" CHECK ("slack_notifications"."attempts" >= 0),
	CONSTRAINT "slack_notifications_sent_at_matches_status" CHECK (("slack_notifications"."status" = 'sent') = ("slack_notifications"."sent_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "slack_notifications" ADD CONSTRAINT "slack_notifications_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slack_notifications_pending_created_at_idx" ON "slack_notifications" USING btree ("created_at","id") WHERE "slack_notifications"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "slack_notifications_refund_id_idx" ON "slack_notifications" USING btree ("refund_id");