ALTER TABLE "agent_runs" ADD COLUMN "retries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "used_fallback_reply" boolean DEFAULT false NOT NULL;