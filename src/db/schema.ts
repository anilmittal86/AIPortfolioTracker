import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const GENERATION_MODES = ['api_web_search', 'manual_import'] as const;
export type GenerationMode = (typeof GENERATION_MODES)[number];

export const REJECTION_REASON_CODES = [
  'INVALID_FORMAT',
  'DUPLICATE',
  'STALE_OR_DELISTED',
  'NOT_FOUND',
  'FETCH_ERROR',
] as const;
export type RejectionReasonCode = (typeof REJECTION_REASON_CODES)[number];

export const PROMPT_SUBMISSION_STATUSES = [
  'pending',
  'used',
  'dismissed',
] as const;
export type PromptSubmissionStatus =
  (typeof PROMPT_SUBMISSION_STATUSES)[number];

export const GENERATION_JOB_STATUSES = [
  'queued',
  'running_llm',
  'repairing_json',
  'validating_market',
  'completed',
  'failed',
  'cancelled',
] as const;
export type GenerationJobStatus = (typeof GENERATION_JOB_STATUSES)[number];

export const PROMPT_GROUP_POLARITIES = ['long', 'bearish_watchlist'] as const;
export type PromptGroupPolarity = (typeof PROMPT_GROUP_POLARITIES)[number];

export const PROMPT_GROUP_VISIBILITIES = ['public', 'hidden'] as const;
export type PromptGroupVisibility = (typeof PROMPT_GROUP_VISIBILITIES)[number];

export const PUBLISH_STATUSES = [
  'private',
  'pending_review',
  'approved',
  'rejected',
] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const BILLING_SOURCES = ['platform', 'byok', 'credits'] as const;
export type BillingSource = (typeof BILLING_SOURCES)[number];

export const AMFI_CATEGORIES = ['Large Cap', 'Mid Cap', 'Small Cap'] as const;
export type AmfiCategory = (typeof AMFI_CATEGORIES)[number];

export const MARKET_CODES = ['IN', 'US'] as const;
export type MarketCodeDb = (typeof MARKET_CODES)[number];

export const REASONING_TYPES = ['raw', 'summary'] as const;
export type ReasoningType = (typeof REASONING_TYPES)[number];

export interface CitedSourceItem {
  url: string;
  title?: string;
  domain: string;
  excerpt?: string;
  cited: boolean;
}

export interface ExcludedCandidateItem {
  symbol: string;
  reason: string;
}

export interface RejectedSymbolAudit {
  symbol: string;
  weight_pct: number;
  reason: string;
  reason_code?: RejectionReasonCode;
}

export const nseSymbols = pgTable(
  'nse_symbols',
  {
    symbol: text('symbol').primaryKey(),
    yf_ticker: text('yf_ticker').notNull().unique(),
    company_name: text('company_name').notNull(),
    is_active: boolean('is_active').notNull().default(true),
  },
  (table) => [index('idx_nse_symbols_active').on(table.is_active)]
);

export const promptGroups = pgTable(
  'prompt_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    display_title: text('display_title').notNull(),
    canonical_prompt: text('canonical_prompt').notNull(),
    prompt_hash: text('prompt_hash').notNull(),
    owner_user_id: uuid('owner_user_id'),
    author_display_name: text('author_display_name'),
    publish_status: text('publish_status', { enum: PUBLISH_STATUSES })
      .notNull()
      .default('private'),
    publish_requested_at: timestamp('publish_requested_at', {
      withTimezone: true,
    }),
    publish_reviewed_at: timestamp('publish_reviewed_at', {
      withTimezone: true,
    }),
    publish_rejection_reason: text('publish_rejection_reason'),
    universe_label: text('universe_label'),
    market: text('market').notNull().default('IN'),
    target_stock_count: integer('target_stock_count'),
    polarity: text('polarity', { enum: PROMPT_GROUP_POLARITIES })
      .notNull()
      .default('long'),
    visibility: text('visibility', { enum: PROMPT_GROUP_VISIBILITIES })
      .notNull()
      .default('public'),
    created_at: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_prompt_groups_platform_hash')
      .on(table.prompt_hash)
      .where(sql`${table.owner_user_id} IS NULL`),
    uniqueIndex('uq_prompt_groups_owner_hash')
      .on(table.owner_user_id, table.prompt_hash)
      .where(sql`${table.owner_user_id} IS NOT NULL`),
    index('idx_prompt_groups_owner').on(table.owner_user_id),
    index('idx_prompt_groups_publish_status').on(table.publish_status),
    index('idx_prompt_groups_universe').on(table.universe_label),
    index('idx_prompt_groups_market').on(table.market),
    index('idx_prompt_groups_polarity').on(table.polarity),
    index('idx_prompt_groups_visibility').on(table.visibility),
  ]
);

export const portfolios = pgTable(
  'portfolios',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    prompt_text: text('prompt_text').notNull(),
    prompt_group_id: uuid('prompt_group_id').references(() => promptGroups.id, {
      onDelete: 'set null',
    }),
    owner_user_id: uuid('owner_user_id'),
    generation_job_id: uuid('generation_job_id'),
    billing_source: text('billing_source', { enum: BILLING_SOURCES })
      .notNull()
      .default('platform'),
    model_id: text('model_id').notNull(),
    model_provider: text('model_provider').notNull(),
    web_search_enabled: boolean('web_search_enabled').notNull().default(true),
    generation_mode: text('generation_mode', {
      enum: GENERATION_MODES,
    }).notNull(),
    market: text('market').notNull().default('IN'),
    currency: text('currency').notNull().default('INR'),
    benchmark_symbol: text('benchmark_symbol').notNull().default('^CRSLDX'),
    created_at: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    t0_price_date: date('t0_price_date', { mode: 'string' }).notNull(),
    initial_capital: numeric('initial_capital', { precision: 14, scale: 2 })
      .notNull()
      .default('1000000.00'),
    rejected_symbols_json: jsonb('rejected_symbols_json')
      .$type<RejectedSymbolAudit[]>()
      .notNull()
      .default([]),
    is_demo_seed: boolean('is_demo_seed').notNull().default(false),
    is_hidden: boolean('is_hidden').notNull().default(false),
    methodology_notes: jsonb('methodology_notes').$type<string[] | null>(),
    reasoning_trace: text('reasoning_trace'),
    reasoning_type: text('reasoning_type', { enum: REASONING_TYPES }),
    cited_sources: jsonb('cited_sources').$type<CitedSourceItem[] | null>(),
    search_queries: jsonb('search_queries').$type<string[] | null>(),
    excluded_candidates: jsonb('excluded_candidates').$type<
      ExcludedCandidateItem[] | null
    >(),
    limitations: jsonb('limitations').$type<string[] | null>(),
  },
  (table) => [
    index('idx_portfolios_model_id').on(table.model_id),
    index('idx_portfolios_t0_date').on(table.t0_price_date),
    index('idx_portfolios_prompt_group_id').on(table.prompt_group_id),
    index('idx_portfolios_owner').on(table.owner_user_id),
    index('idx_portfolios_market').on(table.market),
  ]
);

export const portfolioHoldings = pgTable(
  'portfolio_holdings',
  {
    id: serial('id').primaryKey(),
    portfolio_id: uuid('portfolio_id')
      .notNull()
      .references(() => portfolios.id, { onDelete: 'cascade' }),
    symbol: text('symbol').notNull(),
    yf_ticker: text('yf_ticker').notNull(),
    company_name: text('company_name').notNull(),
    weight_pct: numeric('weight_pct', { precision: 7, scale: 4 }).notNull(),
    entry_price: numeric('entry_price', { precision: 12, scale: 4 }).notNull(),
    units: numeric('units', { precision: 16, scale: 6 }).notNull(),
    rationale: text('rationale').notNull(),
    weight_rationale: text('weight_rationale'),
    source_urls: jsonb('source_urls').$type<string[] | null>(),
  },
  (table) => [
    uniqueIndex('uq_portfolio_holdings_symbol').on(
      table.portfolio_id,
      table.symbol
    ),
    index('idx_portfolio_holdings_portfolio_id').on(table.portfolio_id),
    index('idx_portfolio_holdings_yf_ticker').on(table.yf_ticker),
  ]
);

export const dailyPrices = pgTable(
  'daily_prices',
  {
    yf_ticker: text('yf_ticker').notNull(),
    trade_date: date('trade_date', { mode: 'string' }).notNull(),
    adj_close: numeric('adj_close', { precision: 12, scale: 4 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.yf_ticker, table.trade_date] }),
    index('idx_daily_prices_trade_date').on(table.trade_date),
  ]
);

export const portfolioNavHistory = pgTable(
  'portfolio_nav_history',
  {
    portfolio_id: uuid('portfolio_id')
      .notNull()
      .references(() => portfolios.id, { onDelete: 'cascade' }),
    trade_date: date('trade_date', { mode: 'string' }).notNull(),
    nav: numeric('nav', { precision: 14, scale: 4 }).notNull(),
    benchmark_nav: numeric('benchmark_nav', {
      precision: 14,
      scale: 4,
    }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.portfolio_id, table.trade_date] }),
    index('idx_portfolio_nav_trade_date').on(table.trade_date),
  ]
);

export const syncLogs = pgTable('sync_logs', {
  id: serial('id').primaryKey(),
  started_at: timestamp('started_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  finished_at: timestamp('finished_at', { withTimezone: true }),
  tickers_requested: integer('tickers_requested').notNull().default(0),
  tickers_failed_json: jsonb('tickers_failed_json')
    .$type<string[]>()
    .notNull()
    .default([]),
  status: text('status').notNull(),
});

export const promptSubmissions = pgTable(
  'prompt_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    prompt_text: text('prompt_text').notNull(),
    submitter_name: text('submitter_name'),
    submitter_contact: text('submitter_contact'),
    status: text('status', { enum: PROMPT_SUBMISSION_STATUSES })
      .notNull()
      .default('pending'),
    ip_hash: text('ip_hash').notNull(),
    created_at: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_prompt_submissions_status_created').on(
      table.status,
      table.created_at.desc()
    ),
    index('idx_prompt_submissions_ip_created').on(
      table.ip_hash,
      table.created_at.desc()
    ),
  ]
);

export const generationJobs = pgTable(
  'generation_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    idempotency_key: text('idempotency_key').unique(),
    submission_id: uuid('submission_id'),
    prompt_group_id: uuid('prompt_group_id').references(() => promptGroups.id, {
      onDelete: 'set null',
    }),
    owner_user_id: uuid('owner_user_id'),
    billing_source: text('billing_source', { enum: BILLING_SOURCES })
      .notNull()
      .default('platform'),
    market: text('market').notNull().default('IN'),
    prompt_text: text('prompt_text').notNull(),
    model_id: text('model_id').notNull(),
    provider: text('provider').notNull(),
    api_model: text('api_model').notNull(),
    web_search_enabled: boolean('web_search_enabled').notNull().default(true),
    actual_web_search_used: boolean('actual_web_search_used'),
    status: text('status', { enum: GENERATION_JOB_STATUSES })
      .notNull()
      .default('queued'),
    cancel_requested: boolean('cancel_requested').notNull().default(false),
    progress_stage: text('progress_stage'),
    attempt_count: integer('attempt_count').notNull().default(0),
    started_at: timestamp('started_at', { withTimezone: true }),
    heartbeat_at: timestamp('heartbeat_at', { withTimezone: true }),
    completed_at: timestamp('completed_at', { withTimezone: true }),
    ttft_ms: integer('ttft_ms'),
    elapsed_ms: integer('elapsed_ms'),
    thought_chunks_count: integer('thought_chunks_count').notNull().default(0),
    output_chars: integer('output_chars').notNull().default(0),
    search_queries_count: integer('search_queries_count').notNull().default(0),
    search_queries_json: jsonb('search_queries_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    finish_reason: text('finish_reason'),
    raw_llm_output: text('raw_llm_output'),
    methodology_notes: jsonb('methodology_notes').$type<string[] | null>(),
    reasoning_trace: text('reasoning_trace'),
    reasoning_type: text('reasoning_type', { enum: REASONING_TYPES }),
    cited_sources: jsonb('cited_sources').$type<CitedSourceItem[] | null>(),
    search_queries: jsonb('search_queries').$type<string[] | null>(),
    excluded_candidates: jsonb('excluded_candidates').$type<
      ExcludedCandidateItem[] | null
    >(),
    limitations: jsonb('limitations').$type<string[] | null>(),
    preview_json: jsonb('preview_json').$type<Record<string, unknown> | null>(),
    error_code: text('error_code'),
    error_message: text('error_message'),
    created_at: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_generation_jobs_status_created').on(
      table.status,
      table.created_at.asc()
    ),
    index('idx_generation_jobs_heartbeat').on(table.heartbeat_at),
    index('idx_generation_jobs_prompt_group_id').on(table.prompt_group_id),
    index('idx_generation_jobs_owner_status').on(
      table.owner_user_id,
      table.status
    ),
    index('idx_generation_jobs_market').on(table.market),
  ]
);

export const tickerMetadata = pgTable(
  'ticker_metadata',
  {
    symbol: text('symbol').primaryKey(),
    company_name: text('company_name'),
    market: text('market').notNull().default('IN'),
    currency: text('currency').notNull().default('INR'),
    sector: text('sector'),
    industry: text('industry'),
    market_cap_inr: doublePrecision('market_cap_inr'),
    market_cap_local: doublePrecision('market_cap_local'),
    amfi_category: text('amfi_category', { enum: AMFI_CATEGORIES }),
    amfi_rank: integer('amfi_rank'),
    amfi_period: text('amfi_period'),
    market_cap_updated_at: timestamp('market_cap_updated_at', {
      withTimezone: true,
    }),
    profile_updated_at: timestamp('profile_updated_at', {
      withTimezone: true,
    }),
  },
  (table) => [
    index('idx_ticker_metadata_sector').on(table.sector),
    index('idx_ticker_metadata_amfi_category').on(table.amfi_category),
    index('idx_ticker_metadata_market').on(table.market),
  ]
);

export const tickerFundamentals = pgTable(
  'ticker_fundamentals',
  {
    yf_ticker: text('yf_ticker').primaryKey(),
    market: text('market').notNull(),
    trailing_pe: doublePrecision('trailing_pe'),
    forward_pe: doublePrecision('forward_pe'),
    price_to_book: doublePrecision('price_to_book'),
    roe: doublePrecision('roe'),
    dividend_yield: doublePrecision('dividend_yield'),
    revenue_growth_yoy: doublePrecision('revenue_growth_yoy'),
    earnings_growth_yoy: doublePrecision('earnings_growth_yoy'),
    debt_to_equity: doublePrecision('debt_to_equity'),
    insiders_pct: doublePrecision('insiders_pct'),
    institutions_pct: doublePrecision('institutions_pct'),
    avg_daily_volume: doublePrecision('avg_daily_volume'),
    market_cap: doublePrecision('market_cap'),
    fetched_at: timestamp('fetched_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_ticker_fundamentals_fetched_at').on(table.fetched_at),
  ]
);

export const indexConstituents = pgTable(
  'index_constituents',
  {
    index_key: text('index_key').notNull(),
    symbol: text('symbol').notNull(),
    yf_ticker: text('yf_ticker').notNull(),
    company_name: text('company_name'),
    isin: text('isin'),
    source_url: text('source_url'),
    updated_at: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.index_key, table.symbol] }),
    index('idx_index_constituents_key').on(table.index_key),
  ]
);

export const benchmarkSettings = pgTable('benchmark_settings', {
  id: integer('id').primaryKey(),
  large_cap_cutoff_cr: integer('large_cap_cutoff_cr').notNull().default(106300),
  mid_cap_cutoff_cr: integer('mid_cap_cutoff_cr').notNull().default(33500),
  cutoffs_label: text('cutoffs_label').notNull().default('AMFI Jul 2026'),
  us_large_cap_cutoff_bn: doublePrecision('us_large_cap_cutoff_bn')
    .notNull()
    .default(22.7),
  us_mid_cap_cutoff_bn: doublePrecision('us_mid_cap_cutoff_bn')
    .notNull()
    .default(8.0),
  us_cutoffs_label: text('us_cutoffs_label')
    .notNull()
    .default('S&P 1500 Cutoffs'),
  updated_at: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const userApiKeys = pgTable(
  'user_api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    user_id: uuid('user_id').notNull(),
    provider: text('provider').notNull().default('openrouter'),
    encrypted_key: text('encrypted_key').notNull(),
    key_last4: text('key_last4').notNull(),
    key_label: text('key_label'),
    credit_limit_remaining: doublePrecision('credit_limit_remaining'),
    validated_at: timestamp('validated_at', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_api_keys_user_provider').on(
      table.user_id,
      table.provider
    ),
  ]
);

export type NseSymbolRow = typeof nseSymbols.$inferSelect;
export type PromptGroupRow = typeof promptGroups.$inferSelect;
export type PortfolioRow = typeof portfolios.$inferSelect;
export type PortfolioHoldingRow = typeof portfolioHoldings.$inferSelect;
export type DailyPriceRow = typeof dailyPrices.$inferSelect;
export type PortfolioNavHistoryRow = typeof portfolioNavHistory.$inferSelect;
export type SyncLogRow = typeof syncLogs.$inferSelect;
export type PromptSubmissionRow = typeof promptSubmissions.$inferSelect;
export type GenerationJobRow = typeof generationJobs.$inferSelect;
export type TickerMetadataRow = typeof tickerMetadata.$inferSelect;
export type TickerFundamentalsRow = typeof tickerFundamentals.$inferSelect;
export type IndexConstituentRow = typeof indexConstituents.$inferSelect;
export type BenchmarkSettingsRow = typeof benchmarkSettings.$inferSelect;
export type UserApiKeyRow = typeof userApiKeys.$inferSelect;
