ALTER TYPE "public"."email_status" ADD VALUE 'captured';--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "captured_at" timestamp with time zone;