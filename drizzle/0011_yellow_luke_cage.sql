ALTER TYPE "public"."email_kind" ADD VALUE 'approval_needed' BEFORE 'agent_reply';--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "html" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "rejected_by" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "rejected_at" timestamp with time zone;