CREATE TABLE "settings" (
	"key" text NOT NULL,
	"value" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_pkey" PRIMARY KEY("key"),
	CONSTRAINT "settings_approval_limit_bounds" CHECK ("settings"."key" <> 'approval_threshold_cents' OR "settings"."value" BETWEEN 5000 AND 500000)
);
