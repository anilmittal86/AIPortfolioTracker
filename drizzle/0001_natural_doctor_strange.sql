CREATE TABLE "prompt_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"display_title" text NOT NULL,
	"canonical_prompt" text NOT NULL,
	"prompt_hash" text NOT NULL,
	"universe_label" text,
	"target_stock_count" integer,
	"polarity" text DEFAULT 'long' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_groups_slug_unique" UNIQUE("slug"),
	CONSTRAINT "prompt_groups_prompt_hash_unique" UNIQUE("prompt_hash")
);
--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "prompt_group_id" uuid;--> statement-breakpoint
ALTER TABLE "portfolios" ADD COLUMN "prompt_group_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_prompt_groups_universe" ON "prompt_groups" USING btree ("universe_label");--> statement-breakpoint
CREATE INDEX "idx_prompt_groups_polarity" ON "prompt_groups" USING btree ("polarity");--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_prompt_group_id_prompt_groups_id_fk" FOREIGN KEY ("prompt_group_id") REFERENCES "public"."prompt_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolios" ADD CONSTRAINT "portfolios_prompt_group_id_prompt_groups_id_fk" FOREIGN KEY ("prompt_group_id") REFERENCES "public"."prompt_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_generation_jobs_prompt_group_id" ON "generation_jobs" USING btree ("prompt_group_id");--> statement-breakpoint
CREATE INDEX "idx_portfolios_prompt_group_id" ON "portfolios" USING btree ("prompt_group_id");