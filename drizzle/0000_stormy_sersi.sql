CREATE TABLE "daily_prices" (
	"yf_ticker" text NOT NULL,
	"trade_date" date NOT NULL,
	"adj_close" numeric(12, 4) NOT NULL,
	CONSTRAINT "daily_prices_yf_ticker_trade_date_pk" PRIMARY KEY("yf_ticker","trade_date")
);
--> statement-breakpoint
CREATE TABLE "generation_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text,
	"submission_id" uuid,
	"prompt_text" text NOT NULL,
	"model_id" text NOT NULL,
	"provider" text NOT NULL,
	"api_model" text NOT NULL,
	"web_search_enabled" boolean DEFAULT true NOT NULL,
	"actual_web_search_used" boolean,
	"status" text DEFAULT 'queued' NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"progress_stage" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"ttft_ms" integer,
	"elapsed_ms" integer,
	"thought_chunks_count" integer DEFAULT 0 NOT NULL,
	"output_chars" integer DEFAULT 0 NOT NULL,
	"search_queries_count" integer DEFAULT 0 NOT NULL,
	"search_queries_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"finish_reason" text,
	"raw_llm_output" text,
	"preview_json" jsonb,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_jobs_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "nse_symbols" (
	"symbol" text PRIMARY KEY NOT NULL,
	"yf_ticker" text NOT NULL,
	"company_name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "nse_symbols_yf_ticker_unique" UNIQUE("yf_ticker")
);
--> statement-breakpoint
CREATE TABLE "portfolio_holdings" (
	"id" serial PRIMARY KEY NOT NULL,
	"portfolio_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"yf_ticker" text NOT NULL,
	"company_name" text NOT NULL,
	"weight_pct" numeric(7, 4) NOT NULL,
	"entry_price" numeric(12, 4) NOT NULL,
	"units" numeric(16, 6) NOT NULL,
	"rationale" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_nav_history" (
	"portfolio_id" uuid NOT NULL,
	"trade_date" date NOT NULL,
	"nav" numeric(14, 4) NOT NULL,
	"benchmark_nav" numeric(14, 4) NOT NULL,
	CONSTRAINT "portfolio_nav_history_portfolio_id_trade_date_pk" PRIMARY KEY("portfolio_id","trade_date")
);
--> statement-breakpoint
CREATE TABLE "portfolios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"prompt_text" text NOT NULL,
	"model_id" text NOT NULL,
	"model_provider" text NOT NULL,
	"web_search_enabled" boolean DEFAULT true NOT NULL,
	"generation_mode" text NOT NULL,
	"benchmark_symbol" text DEFAULT '^CRSLDX' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"t0_price_date" date NOT NULL,
	"initial_capital" numeric(14, 2) DEFAULT '1000000.00' NOT NULL,
	"rejected_symbols_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_demo_seed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "portfolios_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "prompt_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_text" text NOT NULL,
	"submitter_name" text,
	"submitter_contact" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"tickers_requested" integer DEFAULT 0 NOT NULL,
	"tickers_failed_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portfolio_holdings" ADD CONSTRAINT "portfolio_holdings_portfolio_id_portfolios_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_nav_history" ADD CONSTRAINT "portfolio_nav_history_portfolio_id_portfolios_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_daily_prices_trade_date" ON "daily_prices" USING btree ("trade_date");--> statement-breakpoint
CREATE INDEX "idx_generation_jobs_status_created" ON "generation_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "idx_generation_jobs_heartbeat" ON "generation_jobs" USING btree ("heartbeat_at");--> statement-breakpoint
CREATE INDEX "idx_nse_symbols_active" ON "nse_symbols" USING btree ("is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_portfolio_holdings_symbol" ON "portfolio_holdings" USING btree ("portfolio_id","symbol");--> statement-breakpoint
CREATE INDEX "idx_portfolio_holdings_portfolio_id" ON "portfolio_holdings" USING btree ("portfolio_id");--> statement-breakpoint
CREATE INDEX "idx_portfolio_holdings_yf_ticker" ON "portfolio_holdings" USING btree ("yf_ticker");--> statement-breakpoint
CREATE INDEX "idx_portfolio_nav_trade_date" ON "portfolio_nav_history" USING btree ("trade_date");--> statement-breakpoint
CREATE INDEX "idx_portfolios_model_id" ON "portfolios" USING btree ("model_id");--> statement-breakpoint
CREATE INDEX "idx_portfolios_t0_date" ON "portfolios" USING btree ("t0_price_date");--> statement-breakpoint
CREATE INDEX "idx_prompt_submissions_status_created" ON "prompt_submissions" USING btree ("status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_prompt_submissions_ip_created" ON "prompt_submissions" USING btree ("ip_hash","created_at" DESC NULLS LAST);