CREATE TABLE "llm_calls" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_micro_usd" integer NOT NULL,
	"purpose" text NOT NULL,
	"agent_run_id" uuid,
	CONSTRAINT "llm_calls_pkey" PRIMARY KEY("id"),
	CONSTRAINT "llm_calls_cost_nonnegative" CHECK ("llm_calls"."cost_micro_usd" >= 0),
	CONSTRAINT "llm_calls_tokens_nonnegative" CHECK ("llm_calls"."input_tokens" >= 0 AND "llm_calls"."output_tokens" >= 0),
	CONSTRAINT "llm_calls_provider_valid" CHECK ("llm_calls"."provider" in ('groq', 'anthropic')),
	CONSTRAINT "llm_calls_purpose_valid" CHECK ("llm_calls"."purpose" in ('agent', 'extract', 'eval'))
);
--> statement-breakpoint
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_agent_run_id_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_calls_created_at_idx" ON "llm_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_calls_agent_run_id_idx" ON "llm_calls" USING btree ("agent_run_id");