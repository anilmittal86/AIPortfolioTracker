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

export const GENERATION_MODES = [
  'api_web_search',
  'api_grounded_csv',
  'manual_import',
] as const;

export type GenerationMode = (typeof GENERATION_MODES)[number];

export interface RejectedSymbolAudit {
  symbol: string;
  weight_pct: number;
  reason: string;
}

export interface OutOfUniverseSymbolAudit {
  symbol: string;
  yf_ticker: string;
  weight_pct: number;
  actual_indices: string[];
  target_universe: string;
}

export const nseSymbols = pgTable(
  'nse_symbols',
  {
    symbol: text('symbol').primaryKey(),
    yf_ticker: text('yf_ticker').notNull().unique(),
    company_name: text('company_name').notNull(),
    isin: text('isin'),
    index_membership: jsonb('index_membership').$type<string[]>().notNull(),
    sector: text('sector').notNull(),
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
    target_universe: text('target_universe').notNull(),
    benchmark_symbol: text('benchmark_symbol').notNull(),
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
    out_of_universe_symbols_json: jsonb('out_of_universe_symbols_json')
      .$type<OutOfUniverseSymbolAudit[]>()
      .notNull()
      .default([]),
    is_demo_seed: boolean('is_demo_seed').notNull().default(false),
  },
  (table) => [
    index('idx_portfolios_model_id').on(table.model_id),
    index('idx_portfolios_benchmark').on(table.benchmark_symbol),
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

export type NseSymbolRow = typeof nseSymbols.$inferSelect;
export type PortfolioRow = typeof portfolios.$inferSelect;
export type PortfolioHoldingRow = typeof portfolioHoldings.$inferSelect;
export type DailyPriceRow = typeof dailyPrices.$inferSelect;
export type PortfolioNavHistoryRow = typeof portfolioNavHistory.$inferSelect;
export type SyncLogRow = typeof syncLogs.$inferSelect;
