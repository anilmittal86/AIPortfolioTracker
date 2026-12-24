import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  syncLogs,
  type GenerationMode,
  type RejectedSymbolAudit,
} from '@/db/schema';
import {
  INITIAL_CAPITAL,
  allocateUnitsAtT0,
  computeDailyNavSeries,
  computeHoldingsAnalytics,
  computeHorizonMetrics,
  roundTo,
  validateWeights,
  type AllocatedHolding,
  type BenchmarkWindowReturns,
  type HorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import { NIFTY_500_BENCHMARK } from '@/lib/benchmarks';
import { detectRequestedStockCount } from '@/lib/llm/router';
import {
  EOD_STALE_GAP_DAYS,
  addCalendarDays,
  calendarDaysBetween,
  formatIstDate,
  hasBenchmarkJumpContamination,
  rebackfillBenchmarkPrices,
  syncIncrementalPrices,
  toNseSymbol,
  toYfTicker,
  type SyncPricesResult,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';
import { computeMaxWeightPct } from '@/lib/portfolios/preview-helpers';
import {
  validatePortfolioCandidate,
  type PortfolioValidationPreview,
  type ValidatedHoldingPreview,
} from '@/lib/portfolios/validator';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;
type DbExecutor = Pick<
  AnyPgDb,
  'select' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
>;

export interface PortfolioHoldingItem {
  symbol: string;
  yf_ticker: string;
  company_name: string;
  weight_pct: number;
  entry_price: number;
  latest_price: number;
  stock_return_pct: number;
  contribution_pct: number;
  units: number;
  rationale: string;
}

export interface PortfolioSummaryItem {
  id: string;
  slug: string;
  title: string;
  prompt_text: string;
  model_id: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: 'api_web_search' | 'manual_import';
  t0_price_date: string;
  created_at: string;
  is_demo_seed: boolean;
  stocks_count: number;
  rejected_count: number;
  holding_symbols: string[];
  metrics: HorizonMetrics;
}

export interface AdminPortfolioListItem {
  id: string;
  slug: string;
  title: string;
  model_id: string;
  t0_price_date: string;
  created_at: string;
  is_demo_seed: boolean;
  stocks_count: number;
}

export interface AdminPortfoliosResult {
  portfolios: AdminPortfolioListItem[];
  last_sync_at: string | null;
}

export interface PortfolioDetailResponse {
  portfolio: {
    id: string;
    slug: string;
    title: string;
    prompt_text: string;
    model_id: string;
    model_provider: string;
    web_search_enabled: boolean;
    generation_mode: 'api_web_search' | 'manual_import';
    benchmark_symbol: string;
    created_at: string;
    t0_price_date: string;
    initial_capital: number;
    is_demo_seed: boolean;
    rejected_symbols: RejectedSymbolAudit[];
  };
  metrics: HorizonMetrics;
  holdings: PortfolioHoldingItem[];
}

export interface ListPortfoliosResult {
  portfolios: PortfolioSummaryItem[];
  nifty500_baseline: BenchmarkWindowReturns;
  last_sync_at: string | null;
  latest_eod_date: string | null;
  available_models: string[];
}

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || 'portfolio';
}

async function generateUniqueSlug(
  db: DbExecutor,
  title: string
): Promise<string> {
  const base = slugifyTitle(title);
  const existing = await db
    .select({ slug: portfolios.slug })
    .from(portfolios)
    .where(eq(portfolios.slug, base));
  if (existing.length === 0) return base;

  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base}-${suffix}`;
}

async function loadPricesMap(
  db: DbExecutor,
  yfTickers: string[],
  minDate?: string
): Promise<Map<string, Map<string, number>>> {
  const map = new Map<string, Map<string, number>>();
  if (yfTickers.length === 0) return map;

  const uniqueTickers = Array.from(new Set(yfTickers));
  const rows = minDate
    ? await db
        .select()
        .from(dailyPrices)
        .where(
          and(
            inArray(dailyPrices.yf_ticker, uniqueTickers),
            gte(dailyPrices.trade_date, minDate)
          )
        )
        .orderBy(asc(dailyPrices.trade_date))
    : await db
        .select()
        .from(dailyPrices)
        .where(inArray(dailyPrices.yf_ticker, uniqueTickers))
        .orderBy(asc(dailyPrices.trade_date));

  for (const r of rows) {
    let tickerMap = map.get(r.yf_ticker);
    if (!tickerMap) {
      tickerMap = new Map<string, number>();
      map.set(r.yf_ticker, tickerMap);
    }
    tickerMap.set(String(r.trade_date).slice(0, 10), Number(r.adj_close));
  }
  return map;
}

async function loadLatestPricesMap(
  db: DbExecutor,
  yfTickers: string[],
  maxDate?: string
): Promise<Map<string, Map<string, number>>> {
  const map = new Map<string, Map<string, number>>();
  if (yfTickers.length === 0) return map;

  const uniqueTickers = Array.from(new Set(yfTickers));
  const whereExpr = maxDate
    ? and(
        inArray(dailyPrices.yf_ticker, uniqueTickers),
        lte(dailyPrices.trade_date, maxDate)
      )
    : inArray(dailyPrices.yf_ticker, uniqueTickers);

  const rows = await db
    .selectDistinctOn([dailyPrices.yf_ticker], {
      yf_ticker: dailyPrices.yf_ticker,
      trade_date: dailyPrices.trade_date,
      adj_close: dailyPrices.adj_close,
    })
    .from(dailyPrices)
    .where(whereExpr)
    .orderBy(dailyPrices.yf_ticker, desc(dailyPrices.trade_date));

  for (const r of rows) {
    const inner = new Map<string, number>();
    inner.set(String(r.trade_date).slice(0, 10), Number(r.adj_close));
    map.set(r.yf_ticker, inner);
  }
  return map;
}

async function upsertMarketData(
  executor: DbExecutor,
  preview: PortfolioValidationPreview
): Promise<void> {
  if (preview.valid_holdings.length > 0) {
    await executor
      .insert(nseSymbols)
      .values(
        preview.valid_holdings.map((h) => ({
          symbol: h.symbol,
          yf_ticker: h.yf_ticker,
          company_name: h.company_name,
          is_active: true,
        }))
      )
      .onConflictDoUpdate({
        target: nseSymbols.symbol,
        set: {
          yf_ticker: sql`excluded.yf_ticker`,
          company_name: sql`excluded.company_name`,
          is_active: true,
        },
      });
  }

  for (let i = 0; i < preview.fetched_bars.length; i += 1000) {
    const chunk = preview.fetched_bars.slice(i, i + 1000);
    await executor
      .insert(dailyPrices)
      .values(
        chunk.map((bar) => ({
          yf_ticker: bar.yfTicker,
          trade_date: bar.tradeDate,
          adj_close: bar.adjClose.toFixed(4),
        }))
      )
      .onConflictDoUpdate({
        target: [dailyPrices.yf_ticker, dailyPrices.trade_date],
        set: { adj_close: sql`excluded.adj_close` },
      });
  }
}

export async function cachePreviewMarketData(
  db: AnyPgDb,
  preview: PortfolioValidationPreview
): Promise<void> {
  if (preview.valid_holdings.length === 0 && preview.fetched_bars.length === 0) {
    return;
  }
  await upsertMarketData(db, preview);
}

export interface LockSnapshotInput {
  title: string;
  prompt_text: string;
  model_id: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: GenerationMode;
  t0_price_date?: string | null;
  benchmark_symbol?: string;
  benchmark_entry_price?: number | null;
  rejected_symbols?: RejectedSymbolAudit[];
  holdings: Array<{
    symbol: string;
    yf_ticker?: string;
    company_name?: string;
    weight_pct: number;
    entry_price?: number;
    units?: number;
    rationale: string;
  }>;
}

export async function prepareLockPreviewFromSnapshot(
  db: AnyPgDb,
  input: LockSnapshotInput,
  options?: { yahooClient?: YahooChartClient; todayIso?: string; now?: Date }
): Promise<PortfolioValidationPreview> {
  const benchmarkTicker = input.benchmark_symbol || NIFTY_500_BENCHMARK.yfTicker;
  const now = options?.now ?? new Date();
  const todayIso = options?.todayIso ?? formatIstDate(now);

  if (input.t0_price_date) {
    const t0Date = input.t0_price_date.slice(0, 10);
    const normalizedHoldings = input.holdings.map((h) => {
      const symbol = toNseSymbol(h.symbol);
      return {
        symbol,
        yf_ticker: h.yf_ticker?.trim().toUpperCase() || toYfTicker(symbol),
        company_name: h.company_name?.trim() || '',
        weight_pct: roundTo(h.weight_pct, 4),
        rationale: h.rationale.trim() || 'Model selection',
      };
    });

    const weightValidation = validateWeights(normalizedHoldings);
    const allTickers = [
      ...normalizedHoldings.map((h) => h.yf_ticker),
      benchmarkTicker,
    ];
    const windowStart = addCalendarDays(t0Date, -14);

    const [cachedPrices, cachedNames] = await Promise.all([
      db
        .select({
          yf_ticker: dailyPrices.yf_ticker,
          trade_date: dailyPrices.trade_date,
          adj_close: dailyPrices.adj_close,
        })
        .from(dailyPrices)
        .where(
          and(
            inArray(dailyPrices.yf_ticker, allTickers),
            gte(dailyPrices.trade_date, windowStart),
            lte(dailyPrices.trade_date, t0Date)
          )
        )
        .orderBy(desc(dailyPrices.trade_date)),
      db
        .select()
        .from(nseSymbols)
        .where(
          inArray(
            nseSymbols.symbol,
            normalizedHoldings.map((h) => h.symbol)
          )
        ),
    ]);

    const latestCachedByTicker = new Map<
      string,
      { tradeDate: string; adjClose: number }
    >();
    for (const row of cachedPrices) {
      const adjClose = Number(row.adj_close);
      if (!Number.isFinite(adjClose) || adjClose <= 0) continue;
      if (!latestCachedByTicker.has(row.yf_ticker)) {
        latestCachedByTicker.set(row.yf_ticker, {
          tradeDate: String(row.trade_date).slice(0, 10),
          adjClose,
        });
      }
    }
    const nameMap = new Map(cachedNames.map((n) => [n.symbol, n.company_name]));

    const benchmarkCached = latestCachedByTicker.get(benchmarkTicker);
    const benchmarkIsFresh =
      Boolean(benchmarkCached) &&
      calendarDaysBetween(benchmarkCached!.tradeDate, todayIso) <=
        EOD_STALE_GAP_DAYS;
    const allHoldingsFresh =
      benchmarkIsFresh &&
      normalizedHoldings.every((h) => {
        const cachedBar = latestCachedByTicker.get(h.yf_ticker);
        return (
          Boolean(cachedBar) &&
          cachedBar!.adjClose > 0 &&
          calendarDaysBetween(
            cachedBar!.tradeDate,
            benchmarkCached!.tradeDate
          ) <= EOD_STALE_GAP_DAYS
        );
      });

    if (benchmarkCached && allHoldingsFresh) {
      // Always lock against authoritative DB adj_close values rather than trusting client-supplied prices.
      const holdingsWithAuthoritativePrices = normalizedHoldings.map((h) => {
        const cachedBar = latestCachedByTicker.get(h.yf_ticker)!;
        return {
          ...h,
          entry_price: cachedBar.adjClose,
          price_date: cachedBar.tradeDate,
        };
      });
      const allocated = allocateUnitsAtT0(
        holdingsWithAuthoritativePrices,
        INITIAL_CAPITAL
      );
      const unitsMap = new Map(allocated.map((a) => [a.symbol, a.units]));
      const validHoldings: ValidatedHoldingPreview[] =
        holdingsWithAuthoritativePrices.map((h) => ({
          symbol: h.symbol,
          yf_ticker: h.yf_ticker,
          company_name: h.company_name || nameMap.get(h.symbol) || h.symbol,
          weight_pct: h.weight_pct,
          original_weight_pct: h.weight_pct,
          entry_price: h.entry_price,
          price_date: h.price_date,
          units: unitsMap.get(h.symbol) ?? 0,
          rationale: h.rationale,
        }));

      return {
        title: input.title.trim(),
        prompt_text: input.prompt_text.trim(),
        model_id: input.model_id.trim(),
        model_provider: input.model_provider.trim(),
        web_search_enabled: input.web_search_enabled,
        generation_mode: input.generation_mode,
        benchmark_symbol: benchmarkTicker,
        benchmark_entry_price: benchmarkCached.adjClose,
        t0_price_date: benchmarkCached.tradeDate,
        initial_capital: INITIAL_CAPITAL,
        requested_count:
          detectRequestedStockCount(input.prompt_text) ??
          validHoldings.length + (input.rejected_symbols?.length ?? 0),
        max_weight_pct: computeMaxWeightPct(validHoldings),
        stale_warning: null,
        valid_holdings: validHoldings,
        rejected_symbols: input.rejected_symbols ?? [],
        weight_validation: weightValidation,
        raw_valid_weight_sum: weightValidation.sumPct,
        auto_normalized: false,
        can_lock: weightValidation.valid && validHoldings.length > 0,
        blocking_errors: weightValidation.valid ? [] : weightValidation.errors,
        fetched_bars: [],
      };
    }
  }

  return validatePortfolioCandidate(
    db,
    {
      title: input.title,
      prompt_text: input.prompt_text,
      model_id: input.model_id,
      model_provider: input.model_provider,
      web_search_enabled: input.web_search_enabled,
      generation_mode: input.generation_mode,
      holdings: input.holdings.map((h) => ({
        symbol: h.symbol,
        weight_pct: h.weight_pct,
        rationale: h.rationale,
      })),
    },
    { yahooClient: options?.yahooClient, todayIso, now }
  );
}

export interface LockedPortfolioSummary {
  id: string;
  slug: string;
  title: string;
  t0_price_date: string;
  holdings_count: number;
}

export async function findRecentDuplicatePortfolio(
  db: AnyPgDb,
  preview: Pick<
    PortfolioValidationPreview,
    'title' | 'prompt_text' | 'model_id' | 't0_price_date'
  >,
  windowMs = 120_000
): Promise<LockedPortfolioSummary | null> {
  if (!preview.t0_price_date) return null;
  const cutoff = new Date(Date.now() - windowMs);
  const [existing] = await db
    .select({
      id: portfolios.id,
      slug: portfolios.slug,
      title: portfolios.title,
      t0_price_date: portfolios.t0_price_date,
    })
    .from(portfolios)
    .where(
      and(
        eq(portfolios.title, preview.title),
        eq(portfolios.model_id, preview.model_id),
        eq(portfolios.t0_price_date, preview.t0_price_date),
        eq(portfolios.prompt_text, preview.prompt_text),
        gte(portfolios.created_at, cutoff)
      )
    )
    .orderBy(desc(portfolios.created_at))
    .limit(1);

  if (!existing) return null;

  const [countRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(portfolioHoldings)
    .where(eq(portfolioHoldings.portfolio_id, existing.id));

  return {
    id: existing.id,
    slug: existing.slug,
    title: existing.title,
    t0_price_date: String(existing.t0_price_date).slice(0, 10),
    holdings_count: Number(countRow?.count ?? 0),
  };
}

export async function lockValidatedPortfolio(
  db: AnyPgDb,
  preview: PortfolioValidationPreview
): Promise<{
  id: string;
  slug: string;
  title: string;
  t0_price_date: string;
  holdings_count: number;
}> {
  if (!preview.can_lock || !preview.t0_price_date) {
    throw new Error(
      `Portfolio cannot be locked: ${preview.blocking_errors.join('; ') || 'missing T0 price date'}`
    );
  }

  const t0Date = preview.t0_price_date;

  return db.transaction(async (tx) => {
    const slug = await generateUniqueSlug(tx, preview.title);
    await upsertMarketData(tx, preview);

    const [created] = await tx
      .insert(portfolios)
      .values({
        slug,
        title: preview.title,
        prompt_text: preview.prompt_text,
        model_id: preview.model_id,
        model_provider: preview.model_provider,
        web_search_enabled: preview.web_search_enabled,
        generation_mode: preview.generation_mode,
        benchmark_symbol: preview.benchmark_symbol,
        t0_price_date: t0Date,
        initial_capital: preview.initial_capital.toFixed(2),
        rejected_symbols_json: preview.rejected_symbols,
        is_demo_seed: false,
      })
      .returning({
        id: portfolios.id,
        slug: portfolios.slug,
        title: portfolios.title,
        t0_price_date: portfolios.t0_price_date,
      });

    await tx.insert(portfolioHoldings).values(
      preview.valid_holdings.map((h) => ({
        portfolio_id: created.id,
        symbol: h.symbol,
        yf_ticker: h.yf_ticker,
        company_name: h.company_name,
        weight_pct: h.weight_pct.toFixed(4),
        entry_price: h.entry_price.toFixed(4),
        units: h.units.toFixed(6),
        rationale: h.rationale,
      }))
    );

    const allTickers = [
      ...preview.valid_holdings.map((h) => h.yf_ticker),
      preview.benchmark_symbol,
    ];
    const pricesMap = await loadPricesMap(
      tx,
      allTickers,
      addCalendarDays(t0Date, -14)
    );
    const allocated: AllocatedHolding[] = preview.valid_holdings.map((h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      weight_pct: h.weight_pct,
      entry_price: h.entry_price,
      units: h.units,
    }));

    const navComputed = computeDailyNavSeries({
      t0Date,
      holdings: allocated,
      benchmarkTicker: preview.benchmark_symbol,
      pricesByTicker: pricesMap,
    });

    const navToInsert =
      navComputed.series.length > 0
        ? navComputed.series
        : [{ trade_date: t0Date, nav: 100, benchmark_nav: 100 }];

    await tx
      .insert(portfolioNavHistory)
      .values(
        navToInsert.map((pt) => ({
          portfolio_id: created.id,
          trade_date: pt.trade_date,
          nav: pt.nav.toFixed(4),
          benchmark_nav: pt.benchmark_nav.toFixed(4),
        }))
      )
      .onConflictDoUpdate({
        target: [
          portfolioNavHistory.portfolio_id,
          portfolioNavHistory.trade_date,
        ],
        set: {
          nav: sql`excluded.nav`,
          benchmark_nav: sql`excluded.benchmark_nav`,
        },
      });

    return {
      id: created.id,
      slug: created.slug,
      title: created.title,
      t0_price_date: String(created.t0_price_date).slice(0, 10),
      holdings_count: preview.valid_holdings.length,
    };
  });
}

export async function listAdminPortfolios(
  db: AnyPgDb
): Promise<AdminPortfoliosResult> {
  const [portfolioRows, holdingCounts, latestLogs] = await Promise.all([
    db
      .select({
        id: portfolios.id,
        slug: portfolios.slug,
        title: portfolios.title,
        model_id: portfolios.model_id,
        t0_price_date: portfolios.t0_price_date,
        is_demo_seed: portfolios.is_demo_seed,
        created_at: portfolios.created_at,
      })
      .from(portfolios)
      .orderBy(desc(portfolios.created_at)),
    db
      .select({
        portfolio_id: portfolioHoldings.portfolio_id,
        count: sql<number>`count(*)`,
      })
      .from(portfolioHoldings)
      .groupBy(portfolioHoldings.portfolio_id),
    db
      .select({
        started_at: syncLogs.started_at,
        finished_at: syncLogs.finished_at,
      })
      .from(syncLogs)
      .orderBy(desc(syncLogs.id))
      .limit(1),
  ]);

  const countMap = new Map<string, number>();
  for (const row of holdingCounts) {
    countMap.set(row.portfolio_id, Number(row.count));
  }

  const lastLog = latestLogs[0];
  const lastSyncAt = lastLog?.finished_at
    ? lastLog.finished_at.toISOString()
    : lastLog?.started_at
      ? lastLog.started_at.toISOString()
      : null;

  return {
    portfolios: portfolioRows.map((p) => ({
      id: p.id,
      slug: p.slug,
      title: p.title,
      model_id: p.model_id,
      t0_price_date: String(p.t0_price_date).slice(0, 10),
      created_at: p.created_at.toISOString(),
      is_demo_seed: p.is_demo_seed,
      stocks_count: countMap.get(p.id) ?? 0,
    })),
    last_sync_at: lastSyncAt,
  };
}

export async function refreshAllPortfoliosAndPrices(
  db: AnyPgDb,
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
    forceBenchmarkRebackfill?: boolean;
  }
): Promise<{
  sync: SyncPricesResult;
  portfoliosUpdated: number;
  benchmarkRebackfilled: boolean;
}> {
  const benchmarkTicker = NIFTY_500_BENCHMARK.yfTicker;
  const allPortfolios = await db.select().from(portfolios);
  const allHoldings = await db.select().from(portfolioHoldings);

  const equityTickers = new Set<string>();
  for (const h of allHoldings) {
    equityTickers.add(h.yf_ticker);
  }

  const shouldRebackfill =
    Boolean(options?.forceBenchmarkRebackfill) ||
    (await hasBenchmarkJumpContamination(db, benchmarkTicker, 12));

  let benchmarkRebackfilled = false;
  let benchmarkRowsUpserted = 0;
  let benchmarkLatestDate: string | null = null;

  if (shouldRebackfill) {
    const backfill = await rebackfillBenchmarkPrices(db, benchmarkTicker, 430, {
      client: options?.yahooClient,
      todayIso: options?.todayIso,
      retryDelayMs: options?.retryDelayMs,
    });
    benchmarkRebackfilled = true;
    benchmarkRowsUpserted = backfill.rowsInserted;
    benchmarkLatestDate = backfill.latestTradeDate;
  }

  const syncTickers = shouldRebackfill
    ? Array.from(equityTickers)
    : Array.from(new Set<string>([benchmarkTicker, ...equityTickers]));

  let sync: SyncPricesResult;
  if (syncTickers.length > 0) {
    const incremental = await syncIncrementalPrices(db, syncTickers, {
      client: options?.yahooClient,
      todayIso: options?.todayIso,
      batchDelayMs: options?.batchDelayMs ?? 150,
      retryDelayMs: options?.retryDelayMs,
    });
    sync = benchmarkRebackfilled
      ? {
          ...incremental,
          tickersRequested: incremental.tickersRequested + 1,
          tickersSucceeded: incremental.tickersSucceeded + 1,
          rowsUpserted: incremental.rowsUpserted + benchmarkRowsUpserted,
          latestTradeDate:
            benchmarkLatestDate &&
            (!incremental.latestTradeDate ||
              benchmarkLatestDate > incremental.latestTradeDate)
              ? benchmarkLatestDate
              : incremental.latestTradeDate,
        }
      : incremental;
  } else {
    const now = new Date();
    const [logRow] = await db
      .insert(syncLogs)
      .values({
        started_at: now,
        finished_at: now,
        tickers_requested: 1,
        tickers_failed_json: [],
        status: 'SUCCESS',
      })
      .returning({ id: syncLogs.id });
    sync = {
      syncLogId: logRow.id,
      tickersRequested: 1,
      tickersSucceeded: 1,
      tickersFailed: [],
      rowsUpserted: benchmarkRowsUpserted,
      latestTradeDate: benchmarkLatestDate,
    };
  }

  if (allPortfolios.length === 0) {
    return { sync, portfoliosUpdated: 0, benchmarkRebackfilled };
  }

  const allNeededTickers = Array.from(
    new Set<string>([benchmarkTicker, ...equityTickers])
  );
  const minT0 = allPortfolios
    .map((p) => String(p.t0_price_date).slice(0, 10))
    .sort()[0];

  const pricesMap = await loadPricesMap(
    db,
    allNeededTickers,
    addCalendarDays(minT0, -14)
  );
  const holdingsByPortfolio = new Map<string, typeof allHoldings>();
  for (const h of allHoldings) {
    const arr = holdingsByPortfolio.get(h.portfolio_id) ?? [];
    arr.push(h);
    holdingsByPortfolio.set(h.portfolio_id, arr);
  }

  let updated = 0;
  for (const p of allPortfolios) {
    const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
    if (pHoldings.length === 0) continue;
    const t0Date = String(p.t0_price_date).slice(0, 10);

    const allocated: AllocatedHolding[] = pHoldings.map((h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      weight_pct: Number(h.weight_pct),
      entry_price: Number(h.entry_price),
      units: Number(h.units),
    }));

    const navRes = computeDailyNavSeries({
      t0Date,
      holdings: allocated,
      benchmarkTicker: p.benchmark_symbol || NIFTY_500_BENCHMARK.yfTicker,
      pricesByTicker: pricesMap,
    });

    if (navRes.series.length > 0) {
      for (let i = 0; i < navRes.series.length; i += 500) {
        const chunk = navRes.series.slice(i, i + 500);
        await db
          .insert(portfolioNavHistory)
          .values(
            chunk.map((pt) => ({
              portfolio_id: p.id,
              trade_date: pt.trade_date,
              nav: pt.nav.toFixed(4),
              benchmark_nav: pt.benchmark_nav.toFixed(4),
            }))
          )
          .onConflictDoUpdate({
            target: [
              portfolioNavHistory.portfolio_id,
              portfolioNavHistory.trade_date,
            ],
            set: {
              nav: sql`excluded.nav`,
              benchmark_nav: sql`excluded.benchmark_nav`,
            },
          });
      }
      updated++;
    }
  }

  return { sync, portfoliosUpdated: updated, benchmarkRebackfilled };
}

export async function listPortfoliosSummary(
  db: AnyPgDb,
  params?: {
    model?: string;
    search?: string;
    sort?: string;
    dir?: 'asc' | 'desc';
  }
): Promise<ListPortfoliosResult> {
  const [allPortfolios, latestLogs] = await Promise.all([
    db.select().from(portfolios).orderBy(desc(portfolios.created_at)),
    db.select().from(syncLogs).orderBy(desc(syncLogs.id)).limit(1),
  ]);

  const allModels = Array.from(
    new Set(
      allPortfolios
        .map((p) => p.model_id.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();

  const lastLog = latestLogs[0];
  const lastSyncAt = lastLog?.finished_at
    ? lastLog.finished_at.toISOString()
    : lastLog?.started_at
      ? lastLog.started_at.toISOString()
      : null;

  const emptyBaseline = (asOfDate: string | null): BenchmarkWindowReturns => ({
    return_1m: null,
    return_3m: null,
    return_6m: null,
    return_1y: null,
    as_of_date: asOfDate,
  });

  if (allPortfolios.length === 0) {
    return {
      portfolios: [],
      nifty500_baseline: emptyBaseline(null),
      last_sync_at: lastSyncAt,
      latest_eod_date: null,
      available_models: [],
    };
  }

  const portfolioIds = allPortfolios.map((p) => p.id);
  const [allHoldings, allNavRows] = await Promise.all([
    db
      .select({
        portfolio_id: portfolioHoldings.portfolio_id,
        symbol: portfolioHoldings.symbol,
        company_name: portfolioHoldings.company_name,
      })
      .from(portfolioHoldings)
      .where(inArray(portfolioHoldings.portfolio_id, portfolioIds)),
    db
      .select()
      .from(portfolioNavHistory)
      .where(inArray(portfolioNavHistory.portfolio_id, portfolioIds))
      .orderBy(asc(portfolioNavHistory.trade_date)),
  ]);

  const holdingsByPortfolio = new Map<
    string,
    Array<{ symbol: string; company_name: string }>
  >();
  for (const h of allHoldings) {
    const arr = holdingsByPortfolio.get(h.portfolio_id) ?? [];
    arr.push({ symbol: h.symbol, company_name: h.company_name });
    holdingsByPortfolio.set(h.portfolio_id, arr);
  }

  const navByPortfolio = new Map<string, NavHistoryPoint[]>();
  let latestNavDate: string | null = null;
  for (const n of allNavRows) {
    const td = String(n.trade_date).slice(0, 10);
    if (!latestNavDate || td > latestNavDate) {
      latestNavDate = td;
    }
    const arr = navByPortfolio.get(n.portfolio_id) ?? [];
    arr.push({
      trade_date: td,
      nav: Number(n.nav),
      benchmark_nav: Number(n.benchmark_nav),
    });
    navByPortfolio.set(n.portfolio_id, arr);
  }

  let summaries: Array<{
    item: PortfolioSummaryItem;
    holdingTokens: Array<{ symbol: string; company_name: string }>;
  }> = allPortfolios.map((p) => {
    const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
    const t0Date = String(p.t0_price_date).slice(0, 10);
    const navSeries = navByPortfolio.get(p.id) ?? [];
    const metrics = computeHorizonMetrics(navSeries, t0Date);

    return {
      item: {
        id: p.id,
        slug: p.slug,
        title: p.title,
        prompt_text: p.prompt_text,
        model_id: p.model_id,
        model_provider: p.model_provider,
        web_search_enabled: p.web_search_enabled,
        generation_mode: p.generation_mode,
        t0_price_date: t0Date,
        created_at: p.created_at.toISOString(),
        is_demo_seed: p.is_demo_seed,
        stocks_count: pHoldings.length,
        rejected_count: (p.rejected_symbols_json ?? []).length,
        holding_symbols: pHoldings.map((h) => h.symbol),
        metrics,
      },
      holdingTokens: pHoldings,
    };
  });

  if (params?.model && params.model !== 'ALL') {
    const modelFilter = params.model.trim().toLowerCase();
    summaries = summaries.filter(
      (s) => s.item.model_id.trim().toLowerCase() === modelFilter
    );
  }

  if (params?.search && params.search.trim().length > 0) {
    const q = params.search.trim().toLowerCase();
    summaries = summaries.filter(
      (s) =>
        s.item.title.toLowerCase().includes(q) ||
        s.item.prompt_text.toLowerCase().includes(q) ||
        s.holdingTokens.some(
          (h) =>
            h.symbol.toLowerCase().includes(q) ||
            h.company_name.toLowerCase().includes(q)
        )
    );
  }

  const sortField = params?.sort ?? 'itd';
  const dir = params?.dir === 'asc' ? 1 : -1;

  summaries.sort((aWrap, bWrap) => {
    const a = aWrap.item;
    const b = bWrap.item;
    const numCmp = (av: number | null, bv: number | null): number => {
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    };

    let cmp = 0;
    switch (sortField) {
      case 'title':
        cmp = a.title.localeCompare(b.title) * dir;
        break;
      case 'model':
        cmp = a.model_id.localeCompare(b.model_id) * dir;
        break;
      case 'inception':
        cmp = a.t0_price_date.localeCompare(b.t0_price_date) * dir;
        break;
      case 'stocks':
        cmp = (a.stocks_count - b.stocks_count) * dir;
        break;
      case '1m':
        cmp = numCmp(a.metrics.return_1m, b.metrics.return_1m);
        break;
      case '3m':
        cmp = numCmp(a.metrics.return_3m, b.metrics.return_3m);
        break;
      case '6m':
        cmp = numCmp(a.metrics.return_6m, b.metrics.return_6m);
        break;
      case '1y':
        cmp = numCmp(a.metrics.return_1y, b.metrics.return_1y);
        break;
      case 'itd':
      default:
        cmp = numCmp(a.metrics.return_itd, b.metrics.return_itd);
        break;
    }

    return cmp !== 0 ? cmp : b.created_at.localeCompare(a.created_at);
  });

  return {
    portfolios: summaries.map((s) => s.item),
    nifty500_baseline: emptyBaseline(latestNavDate),
    last_sync_at: lastSyncAt,
    latest_eod_date: latestNavDate,
    available_models: allModels,
  };
}

export async function getPortfolioDetail(
  db: AnyPgDb,
  slug: string
): Promise<PortfolioDetailResponse | null> {
  const [p] = await db
    .select()
    .from(portfolios)
    .where(eq(portfolios.slug, slug));
  if (!p) return null;

  const [pHoldings, rawNavRows] = await Promise.all([
    db
      .select()
      .from(portfolioHoldings)
      .where(eq(portfolioHoldings.portfolio_id, p.id)),
    db
      .select()
      .from(portfolioNavHistory)
      .where(eq(portfolioNavHistory.portfolio_id, p.id))
      .orderBy(asc(portfolioNavHistory.trade_date)),
  ]);

  const t0Date = String(p.t0_price_date).slice(0, 10);
  const navSeries: NavHistoryPoint[] = rawNavRows.map((n) => ({
    trade_date: String(n.trade_date).slice(0, 10),
    nav: Number(n.nav),
    benchmark_nav: Number(n.benchmark_nav),
  }));

  const metrics = computeHorizonMetrics(navSeries, t0Date);
  const asOfDate = metrics.as_of_date ?? t0Date;

  const pricesMap = await loadLatestPricesMap(
    db,
    pHoldings.map((h) => h.yf_ticker),
    asOfDate
  );

  const allocated: AllocatedHolding[] = pHoldings.map((h) => ({
    symbol: h.symbol,
    yf_ticker: h.yf_ticker,
    weight_pct: Number(h.weight_pct),
    entry_price: Number(h.entry_price),
    units: Number(h.units),
  }));

  const analytics = computeHoldingsAnalytics(allocated, pricesMap, asOfDate);
  const analyticsMap = new Map(analytics.map((a) => [a.symbol, a]));

  const holdings: PortfolioHoldingItem[] = pHoldings
    .map((h) => {
      const a = analyticsMap.get(h.symbol);
      return {
        symbol: h.symbol,
        yf_ticker: h.yf_ticker,
        company_name: h.company_name,
        weight_pct: Number(h.weight_pct),
        entry_price: Number(h.entry_price),
        latest_price: a?.latest_price ?? Number(h.entry_price),
        stock_return_pct: a?.stock_return_pct ?? 0,
        contribution_pct: a?.contribution_pct ?? 0,
        units: Number(h.units),
        rationale: h.rationale,
      };
    })
    .sort((a, b) => b.weight_pct - a.weight_pct);

  return {
    portfolio: {
      id: p.id,
      slug: p.slug,
      title: p.title,
      prompt_text: p.prompt_text,
      model_id: p.model_id,
      model_provider: p.model_provider,
      web_search_enabled: p.web_search_enabled,
      generation_mode: p.generation_mode,
      benchmark_symbol: p.benchmark_symbol,
      created_at: p.created_at.toISOString(),
      t0_price_date: t0Date,
      initial_capital: Number(p.initial_capital),
      is_demo_seed: p.is_demo_seed,
      rejected_symbols: p.rejected_symbols_json ?? [],
    },
    metrics,
    holdings,
  };
}

export async function renamePortfolioBySlug(
  db: AnyPgDb,
  slug: string,
  title: string
): Promise<{ id: string; slug: string; title: string } | null> {
  const [updated] = await db
    .update(portfolios)
    .set({ title: title.trim() })
    .where(eq(portfolios.slug, slug))
    .returning({
      id: portfolios.id,
      slug: portfolios.slug,
      title: portfolios.title,
    });
  return updated ?? null;
}

export async function deletePortfolioBySlug(
  db: AnyPgDb,
  slug: string
): Promise<boolean> {
  const deleted = await db
    .delete(portfolios)
    .where(eq(portfolios.slug, slug))
    .returning({ id: portfolios.id });
  return deleted.length > 0;
}
