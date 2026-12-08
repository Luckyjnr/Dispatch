ALTER TABLE "agent_runs" ADD COLUMN "provider" text DEFAULT 'groq' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "cost_micro_usd" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_cost_nonnegative" CHECK ("agent_runs"."cost_micro_usd" >= 0);