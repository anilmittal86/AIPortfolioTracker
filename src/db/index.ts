import postgres from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

export type AppDatabase = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __pgClient?: postgres.Sql;
  __drizzleDb?: AppDatabase;
};

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      'DATABASE_URL environment variable is required to connect to PostgreSQL.'
    );
  }
  return url;
}

export function getSqlClient(): postgres.Sql {
  if (!globalForDb.__pgClient) {
    const url = getDatabaseUrl();
    globalForDb.__pgClient = postgres(url, {
      prepare: false,
      max: 2,
      idle_timeout: 5,
      max_lifetime: 60,
      connect_timeout: 20,
    });
  }
  return globalForDb.__pgClient;
}

export function getDb(): AppDatabase {
  if (!globalForDb.__drizzleDb) {
    globalForDb.__drizzleDb = drizzle(getSqlClient(), { schema });
  }
  return globalForDb.__drizzleDb;
}

export const SCHEMA_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS nse_symbols (
    symbol TEXT PRIMARY KEY,
    yf_ticker TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_nse_symbols_active ON nse_symbols (is_active)`,
  `CREATE TABLE IF NOT EXISTS prompt_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    display_title TEXT NOT NULL,
    canonical_prompt TEXT NOT NULL,
    prompt_hash TEXT NOT NULL,
    owner_user_id UUID,
    author_display_name TEXT,
    publish_status TEXT NOT NULL DEFAULT 'private',
    publish_requested_at TIMESTAMPTZ,
    publish_reviewed_at TIMESTAMPTZ,
    publish_rejection_reason TEXT,
    universe_label TEXT,
    market TEXT NOT NULL DEFAULT 'IN',
    target_stock_count INTEGER,
    polarity TEXT NOT NULL DEFAULT 'long',
    visibility TEXT NOT NULL DEFAULT 'public',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_prompt_groups_platform_hash ON prompt_groups (prompt_hash) WHERE owner_user_id IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_prompt_groups_owner_hash ON prompt_groups (owner_user_id, prompt_hash) WHERE owner_user_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_owner ON prompt_groups (owner_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_publish_status ON prompt_groups (publish_status)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_universe ON prompt_groups (universe_label)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_market ON prompt_groups (market)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_polarity ON prompt_groups (polarity)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_groups_visibility ON prompt_groups (visibility)`,
  `CREATE TABLE IF NOT EXISTS portfolios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    prompt_group_id UUID REFERENCES prompt_groups(id) ON DELETE SET NULL,
    owner_user_id UUID,
    generation_job_id UUID,
    billing_source TEXT NOT NULL DEFAULT 'platform',
    model_id TEXT NOT NULL,
    model_provider TEXT NOT NULL,
    web_search_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    generation_mode TEXT NOT NULL,
    market TEXT NOT NULL DEFAULT 'IN',
    currency TEXT NOT NULL DEFAULT 'INR',
    benchmark_symbol TEXT NOT NULL DEFAULT '^CRSLDX',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    t0_price_date DATE NOT NULL,
    initial_capital NUMERIC(14, 2) NOT NULL DEFAULT 1000000.00,
    rejected_symbols_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_demo_seed BOOLEAN NOT NULL DEFAULT FALSE,
    is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
    methodology_notes JSONB,
    reasoning_trace TEXT,
    reasoning_type TEXT,
    cited_sources JSONB,
    search_queries JSONB,
    excluded_candidates JSONB,
    limitations JSONB
  )`,
  `CREATE INDEX IF NOT EXISTS idx_portfolios_model_id ON portfolios (model_id)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolios_t0_date ON portfolios (t0_price_date)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolios_prompt_group_id ON portfolios (prompt_group_id)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolios_owner ON portfolios (owner_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolios_market ON portfolios (market)`,
  `CREATE TABLE IF NOT EXISTS portfolio_holdings (
    id SERIAL PRIMARY KEY,
    portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL,
    yf_ticker TEXT NOT NULL,
    company_name TEXT NOT NULL,
    weight_pct NUMERIC(7, 4) NOT NULL,
    entry_price NUMERIC(12, 4) NOT NULL,
    units NUMERIC(16, 6) NOT NULL,
    rationale TEXT NOT NULL,
    weight_rationale TEXT,
    source_urls JSONB
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_portfolio_holdings_symbol ON portfolio_holdings (portfolio_id, symbol)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolio_holdings_portfolio_id ON portfolio_holdings (portfolio_id)`,
  `CREATE INDEX IF NOT EXISTS idx_portfolio_holdings_yf_ticker ON portfolio_holdings (yf_ticker)`,
  `CREATE TABLE IF NOT EXISTS daily_prices (
    yf_ticker TEXT NOT NULL,
    trade_date DATE NOT NULL,
    adj_close NUMERIC(12, 4) NOT NULL,
    PRIMARY KEY (yf_ticker, trade_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_prices_trade_date ON daily_prices (trade_date)`,
  `CREATE TABLE IF NOT EXISTS portfolio_nav_history (
    portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    trade_date DATE NOT NULL,
    nav NUMERIC(14, 4) NOT NULL,
    benchmark_nav NUMERIC(14, 4) NOT NULL,
    PRIMARY KEY (portfolio_id, trade_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_portfolio_nav_trade_date ON portfolio_nav_history (trade_date)`,
  `CREATE TABLE IF NOT EXISTS sync_logs (
    id SERIAL PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    tickers_requested INTEGER NOT NULL DEFAULT 0,
    tickers_failed_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS prompt_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    prompt_text TEXT NOT NULL,
    submitter_name TEXT,
    submitter_contact TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    ip_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_submissions_status_created ON prompt_submissions (status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_prompt_submissions_ip_created ON prompt_submissions (ip_hash, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS generation_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT UNIQUE,
    submission_id UUID,
    prompt_group_id UUID REFERENCES prompt_groups(id) ON DELETE SET NULL,
    owner_user_id UUID,
    billing_source TEXT NOT NULL DEFAULT 'platform',
    market TEXT NOT NULL DEFAULT 'IN',
    prompt_text TEXT NOT NULL,
    model_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    api_model TEXT NOT NULL,
    web_search_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    actual_web_search_used BOOLEAN,
    status TEXT NOT NULL DEFAULT 'queued',
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    progress_stage TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    ttft_ms INTEGER,
    elapsed_ms INTEGER,
    thought_chunks_count INTEGER NOT NULL DEFAULT 0,
    output_chars INTEGER NOT NULL DEFAULT 0,
    search_queries_count INTEGER NOT NULL DEFAULT 0,
    search_queries_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    finish_reason TEXT,
    raw_llm_output TEXT,
    methodology_notes JSONB,
    reasoning_trace TEXT,
    reasoning_type TEXT,
    cited_sources JSONB,
    search_queries JSONB,
    excluded_candidates JSONB,
    limitations JSONB,
    preview_json JSONB,
    error_code TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_status_created ON generation_jobs (status, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_heartbeat ON generation_jobs (heartbeat_at)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_prompt_group_id ON generation_jobs (prompt_group_id)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_owner_status ON generation_jobs (owner_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_market ON generation_jobs (market)`,
  `CREATE TABLE IF NOT EXISTS ticker_metadata (
    symbol TEXT PRIMARY KEY,
    company_name TEXT,
    market TEXT NOT NULL DEFAULT 'IN',
    currency TEXT NOT NULL DEFAULT 'INR',
    sector TEXT,
    industry TEXT,
    market_cap_inr DOUBLE PRECISION,
    market_cap_local DOUBLE PRECISION,
    amfi_category TEXT,
    amfi_rank INTEGER,
    amfi_period TEXT,
    market_cap_updated_at TIMESTAMPTZ,
    profile_updated_at TIMESTAMPTZ
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ticker_metadata_sector ON ticker_metadata (sector)`,
  `CREATE INDEX IF NOT EXISTS idx_ticker_metadata_amfi_category ON ticker_metadata (amfi_category)`,
  `CREATE INDEX IF NOT EXISTS idx_ticker_metadata_market ON ticker_metadata (market)`,
  `CREATE TABLE IF NOT EXISTS ticker_fundamentals (
    yf_ticker TEXT PRIMARY KEY,
    market TEXT NOT NULL,
    trailing_pe DOUBLE PRECISION,
    forward_pe DOUBLE PRECISION,
    price_to_book DOUBLE PRECISION,
    roe DOUBLE PRECISION,
    dividend_yield DOUBLE PRECISION,
    revenue_growth_yoy DOUBLE PRECISION,
    earnings_growth_yoy DOUBLE PRECISION,
    debt_to_equity DOUBLE PRECISION,
    insiders_pct DOUBLE PRECISION,
    institutions_pct DOUBLE PRECISION,
    avg_daily_volume DOUBLE PRECISION,
    market_cap DOUBLE PRECISION,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ticker_fundamentals_fetched_at ON ticker_fundamentals (fetched_at)`,
  `CREATE TABLE IF NOT EXISTS index_constituents (
    index_key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    yf_ticker TEXT NOT NULL,
    company_name TEXT,
    isin TEXT,
    source_url TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (index_key, symbol)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_index_constituents_key ON index_constituents (index_key)`,
  `CREATE TABLE IF NOT EXISTS benchmark_settings (
    id INTEGER PRIMARY KEY,
    large_cap_cutoff_cr INTEGER NOT NULL DEFAULT 106300,
    mid_cap_cutoff_cr INTEGER NOT NULL DEFAULT 33500,
    cutoffs_label TEXT NOT NULL DEFAULT 'AMFI Jul 2026',
    us_large_cap_cutoff_bn DOUBLE PRECISION NOT NULL DEFAULT 22.7,
    us_mid_cap_cutoff_bn DOUBLE PRECISION NOT NULL DEFAULT 8.0,
    us_cutoffs_label TEXT NOT NULL DEFAULT 'S&P 1500 Cutoffs',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS user_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    provider TEXT NOT NULL DEFAULT 'openrouter',
    encrypted_key TEXT NOT NULL,
    key_last4 TEXT NOT NULL,
    key_label TEXT,
    credit_limit_remaining DOUBLE PRECISION,
    validated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_user_api_keys_user_provider ON user_api_keys (user_id, provider)`,
];

export { schema };
