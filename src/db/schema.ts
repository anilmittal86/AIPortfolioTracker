import {
  boolean,
  date,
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

export const portfolios = pgTable(
  'portfolios',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    prompt_text: text('prompt_text').notNull(),
    model_id: text('model_id').notNull(),
    model_provider: text('model_provider').notNull(),
    web_search_enabled: boolean('web_search_enabled').notNull().default(true),
    generation_mode: text('generation_mode', {
      enum: GENERATION_MODES,
    }).notNull(),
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
  },
  (table) => [
    index('idx_portfolios_model_id').on(table.model_id),
    index('idx_portfolios_t0_date').on(table.t0_price_date),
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

export type NseSymbolRow = typeof nseSymbols.$inferSelect;
export type PortfolioRow = typeof portfolios.$inferSelect;
export type PortfolioHoldingRow = typeof portfolioHoldings.$inferSelect;
export type DailyPriceRow = typeof dailyPrices.$inferSelect;
export type PortfolioNavHistoryRow = typeof portfolioNavHistory.$inferSelect;
export type SyncLogRow = typeof syncLogs.$inferSelect;
export type PromptSubmissionRow = typeof promptSubmissions.$inferSelect;
