import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  syncLogs,
  type OutOfUniverseSymbolAudit,
  type RejectedSymbolAudit,
} from '@/db/schema';
import {
  computeDailyNavSeries,
  computeHoldingsAnalytics,
  computeHorizonMetrics,
  roundTo,
  type AllocatedHolding,
  type HorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import { BENCHMARK_DEFINITIONS, resolveBenchmarkByTicker } from '@/lib/benchmarks';
import {
  syncIncrementalPrices,
  type SyncPricesResult,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';
import type { PortfolioValidationPreview } from '@/lib/portfolios/validator';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface PortfolioCompactHolding {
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
  generation_mode: 'api_web_search' | 'api_grounded_csv' | 'manual_import';
  target_universe: string;
  benchmark_symbol: string;
  active_benchmark_symbol: string;
  active_benchmark_name: string;
  t0_price_date: string;
  created_at: string;
  is_demo_seed: boolean;
  stocks_count: number;
  rejected_count: number;
  out_of_universe_count: number;
  metrics: HorizonMetrics;
  nav_series: NavHistoryPoint[];
  compact_holdings: PortfolioCompactHolding[];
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
    generation_mode: 'api_web_search' | 'api_grounded_csv' | 'manual_import';
    target_universe: string;
    benchmark_symbol: string;
    active_benchmark_symbol: string;
    active_benchmark_name: string;
    created_at: string;
    t0_price_date: string;
    initial_capital: number;
    is_demo_seed: boolean;
    rejected_symbols: RejectedSymbolAudit[];
    out_of_universe_symbols: OutOfUniverseSymbolAudit[];
  };
  metrics: HorizonMetrics;
  nav_series: NavHistoryPoint[];
  holdings: PortfolioCompactHolding[];
}

export interface ListPortfoliosResult {
  portfolios: PortfolioSummaryItem[];
  last_sync_at: string | null;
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

async function generateUniqueSlug(db: AnyPgDb, title: string): Promise<string> {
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
  db: AnyPgDb,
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

function rebaseNavSeriesToBenchmark(
  baseSeries: readonly NavHistoryPoint[],
  t0Date: string,
  overrideBenchmarkTicker: string,
  pricesMap: ReadonlyMap<string, ReadonlyMap<string, number>>
): NavHistoryPoint[] {
  const benchPrices = pricesMap.get(overrideBenchmarkTicker);
  if (!benchPrices || benchPrices.size === 0 || baseSeries.length === 0) {
    return [...baseSeries];
  }

  const datesSorted = Array.from(benchPrices.keys()).sort();
  let anchorPx = benchPrices.get(t0Date);
  if (anchorPx === undefined) {
    for (let i = datesSorted.length - 1; i >= 0; i--) {
      if (datesSorted[i] <= t0Date) {
        anchorPx = benchPrices.get(datesSorted[i]);
        break;
      }
    }
  }
  if (anchorPx === undefined) {
    anchorPx = benchPrices.get(datesSorted[0]);
  }
  if (!anchorPx || anchorPx <= 0) {
    return [...baseSeries];
  }

  let lastKnown = anchorPx;
  return baseSeries.map((pt) => {
    const px = benchPrices.get(pt.trade_date);
    if (px !== undefined && px > 0) {
      lastKnown = px;
    }
    return {
      trade_date: pt.trade_date,
      nav: pt.nav,
      benchmark_nav: roundTo((lastKnown / anchorPx) * 100, 4),
    };
  });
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

  const slug = await generateUniqueSlug(db, preview.title);
  const t0Date = preview.t0_price_date;

  // Persist verified Yahoo Finance bars into daily_prices first
  for (let i = 0; i < preview.fetched_bars.length; i += 1000) {
    const chunk = preview.fetched_bars.slice(i, i + 1000);
    await db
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

  const [created] = await db
    .insert(portfolios)
    .values({
      slug,
      title: preview.title,
      prompt_text: preview.prompt_text,
      model_id: preview.model_id,
      model_provider: preview.model_provider,
      web_search_enabled: preview.web_search_enabled,
      generation_mode: preview.generation_mode,
      target_universe: preview.target_universe,
      benchmark_symbol: preview.benchmark_symbol,
      t0_price_date: t0Date,
      initial_capital: preview.initial_capital.toFixed(2),
      rejected_symbols_json: preview.rejected_symbols,
      out_of_universe_symbols_json: preview.out_of_universe_symbols,
      is_demo_seed: false,
    })
    .returning({
      id: portfolios.id,
      slug: portfolios.slug,
      title: portfolios.title,
      t0_price_date: portfolios.t0_price_date,
    });

  await db.insert(portfolioHoldings).values(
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

  // Compute initial NAV history from t0Date through latest available bars
  const allTickers = [
    ...preview.valid_holdings.map((h) => h.yf_ticker),
    preview.benchmark_symbol,
  ];
  const pricesMap = await loadPricesMap(db, allTickers, t0Date);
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

  await db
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
}

export async function refreshAllPortfoliosAndPrices(
  db: AnyPgDb,
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
  }
): Promise<{
  sync: SyncPricesResult;
  portfoliosUpdated: number;
}> {
  const allPortfolios = await db.select().from(portfolios);
  const allHoldings = await db.select().from(portfolioHoldings);

  const tickerSet = new Set<string>();
  for (const b of BENCHMARK_DEFINITIONS) {
    tickerSet.add(b.yfTicker);
    if (b.fallbackYfTicker) tickerSet.add(b.fallbackYfTicker);
  }
  for (const p of allPortfolios) {
    tickerSet.add(p.benchmark_symbol);
  }
  for (const h of allHoldings) {
    tickerSet.add(h.yf_ticker);
  }

  const sync = await syncIncrementalPrices(db, Array.from(tickerSet), {
    client: options?.yahooClient,
    todayIso: options?.todayIso,
    batchDelayMs: options?.batchDelayMs ?? 150,
    retryDelayMs: options?.retryDelayMs,
  });

  if (allPortfolios.length === 0) {
    return { sync, portfoliosUpdated: 0 };
  }

  const minT0 = allPortfolios
    .map((p) => String(p.t0_price_date).slice(0, 10))
    .sort()[0];

  const pricesMap = await loadPricesMap(db, Array.from(tickerSet), minT0);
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
      benchmarkTicker: p.benchmark_symbol,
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

  return { sync, portfoliosUpdated: updated };
}

export async function listPortfoliosSummary(
  db: AnyPgDb,
  params?: {
    model?: string;
    benchmarkOverride?: string;
    search?: string;
    sort?: string;
    dir?: 'asc' | 'desc';
  }
): Promise<ListPortfoliosResult> {
  const allPortfolios = await db
    .select()
    .from(portfolios)
    .orderBy(desc(portfolios.created_at));

  const allModels = Array.from(
    new Set(allPortfolios.map((p) => p.model_id))
  ).sort();

  const [lastLog] = await db
    .select()
    .from(syncLogs)
    .orderBy(desc(syncLogs.id))
    .limit(1);

  const lastSyncAt = lastLog?.finished_at
    ? lastLog.finished_at.toISOString()
    : lastLog?.started_at
      ? lastLog.started_at.toISOString()
      : null;

  if (allPortfolios.length === 0) {
    return {
      portfolios: [],
      last_sync_at: lastSyncAt,
      available_models: [],
    };
  }

  const portfolioIds = allPortfolios.map((p) => p.id);
  const allHoldings = await db
    .select()
    .from(portfolioHoldings)
    .where(inArray(portfolioHoldings.portfolio_id, portfolioIds));

  const allNavRows = await db
    .select()
    .from(portfolioNavHistory)
    .where(inArray(portfolioNavHistory.portfolio_id, portfolioIds))
    .orderBy(asc(portfolioNavHistory.trade_date));

  const holdingsByPortfolio = new Map<string, typeof allHoldings>();
  const allTickers = new Set<string>();
  for (const h of allHoldings) {
    const arr = holdingsByPortfolio.get(h.portfolio_id) ?? [];
    arr.push(h);
    holdingsByPortfolio.set(h.portfolio_id, arr);
    allTickers.add(h.yf_ticker);
  }

  const benchmarkOverride = params?.benchmarkOverride?.trim() || null;
  if (benchmarkOverride) {
    allTickers.add(benchmarkOverride);
  }

  const navByPortfolio = new Map<string, NavHistoryPoint[]>();
  for (const n of allNavRows) {
    const arr = navByPortfolio.get(n.portfolio_id) ?? [];
    arr.push({
      trade_date: String(n.trade_date).slice(0, 10),
      nav: Number(n.nav),
      benchmark_nav: Number(n.benchmark_nav),
    });
    navByPortfolio.set(n.portfolio_id, arr);
  }

  const minT0 = allPortfolios
    .map((p) => String(p.t0_price_date).slice(0, 10))
    .sort()[0];
  const pricesMap = await loadPricesMap(db, Array.from(allTickers), minT0);

  let summaries: PortfolioSummaryItem[] = allPortfolios.map((p) => {
    const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
    const t0Date = String(p.t0_price_date).slice(0, 10);
    const rawSeries = navByPortfolio.get(p.id) ?? [];
    const activeBenchmark = benchmarkOverride ?? p.benchmark_symbol;
    const navSeries = benchmarkOverride
      ? rebaseNavSeriesToBenchmark(
          rawSeries,
          t0Date,
          benchmarkOverride,
          pricesMap
        )
      : rawSeries;

    const metrics = computeHorizonMetrics(navSeries, t0Date);
    const asOfDate = metrics.as_of_date ?? t0Date;

    const allocated: AllocatedHolding[] = pHoldings.map((h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      weight_pct: Number(h.weight_pct),
      entry_price: Number(h.entry_price),
      units: Number(h.units),
    }));

    const analytics = computeHoldingsAnalytics(allocated, pricesMap, asOfDate);
    const analyticsMap = new Map(analytics.map((a) => [a.symbol, a]));

    const compactHoldings: PortfolioCompactHolding[] = pHoldings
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

    const benchMeta = resolveBenchmarkByTicker(activeBenchmark);

    return {
      id: p.id,
      slug: p.slug,
      title: p.title,
      prompt_text: p.prompt_text,
      model_id: p.model_id,
      model_provider: p.model_provider,
      web_search_enabled: p.web_search_enabled,
      generation_mode: p.generation_mode,
      target_universe: p.target_universe,
      benchmark_symbol: p.benchmark_symbol,
      active_benchmark_symbol: activeBenchmark,
      active_benchmark_name: benchMeta?.displayName ?? activeBenchmark,
      t0_price_date: t0Date,
      created_at: p.created_at.toISOString(),
      is_demo_seed: p.is_demo_seed,
      stocks_count: pHoldings.length,
      rejected_count: (p.rejected_symbols_json ?? []).length,
      out_of_universe_count: (p.out_of_universe_symbols_json ?? []).length,
      metrics,
      nav_series: navSeries,
      compact_holdings: compactHoldings,
    };
  });

  if (params?.model && params.model !== 'ALL') {
    const modelFilter = params.model.toLowerCase();
    summaries = summaries.filter(
      (s) => s.model_id.toLowerCase() === modelFilter
    );
  }

  if (params?.search && params.search.trim().length > 0) {
    const q = params.search.trim().toLowerCase();
    summaries = summaries.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.prompt_text.toLowerCase().includes(q) ||
        s.compact_holdings.some(
          (h) =>
            h.symbol.toLowerCase().includes(q) ||
            h.company_name.toLowerCase().includes(q)
        )
    );
  }

  const sortField = params?.sort ?? 'itd';
  const dir = params?.dir === 'asc' ? 1 : -1;

  summaries.sort((a, b) => {
    const numCmp = (av: number | null, bv: number | null): number => {
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    };

    switch (sortField) {
      case 'title':
        return a.title.localeCompare(b.title) * dir;
      case 'model':
        return a.model_id.localeCompare(b.model_id) * dir;
      case 'inception':
        return a.t0_price_date.localeCompare(b.t0_price_date) * dir;
      case 'stocks':
        return (a.stocks_count - b.stocks_count) * dir;
      case '1m':
        return numCmp(a.metrics.return_1m, b.metrics.return_1m);
      case '3m':
        return numCmp(a.metrics.return_3m, b.metrics.return_3m);
      case '6m':
        return numCmp(a.metrics.return_6m, b.metrics.return_6m);
      case '1y':
        return numCmp(a.metrics.return_1y, b.metrics.return_1y);
      case 'alpha':
        return numCmp(a.metrics.alpha, b.metrics.alpha);
      case 'itd':
      default:
        return numCmp(a.metrics.return_itd, b.metrics.return_itd);
    }
  });

  return {
    portfolios: summaries,
    last_sync_at: lastSyncAt,
    available_models: allModels,
  };
}

export async function getPortfolioDetail(
  db: AnyPgDb,
  slug: string,
  benchmarkOverride?: string | null
): Promise<PortfolioDetailResponse | null> {
  const [p] = await db
    .select()
    .from(portfolios)
    .where(eq(portfolios.slug, slug));
  if (!p) return null;

  const pHoldings = await db
    .select()
    .from(portfolioHoldings)
    .where(eq(portfolioHoldings.portfolio_id, p.id));

  const rawNavRows = await db
    .select()
    .from(portfolioNavHistory)
    .where(eq(portfolioNavHistory.portfolio_id, p.id))
    .orderBy(asc(portfolioNavHistory.trade_date));

  const t0Date = String(p.t0_price_date).slice(0, 10);
  const activeBenchmark = benchmarkOverride?.trim() || p.benchmark_symbol;

  const tickerList = [
    ...pHoldings.map((h) => h.yf_ticker),
    activeBenchmark,
  ];
  const pricesMap = await loadPricesMap(db, tickerList, t0Date);

  const baseSeries: NavHistoryPoint[] = rawNavRows.map((n) => ({
    trade_date: String(n.trade_date).slice(0, 10),
    nav: Number(n.nav),
    benchmark_nav: Number(n.benchmark_nav),
  }));

  const navSeries =
    benchmarkOverride && benchmarkOverride !== p.benchmark_symbol
      ? rebaseNavSeriesToBenchmark(
          baseSeries,
          t0Date,
          activeBenchmark,
          pricesMap
        )
      : baseSeries;

  const metrics = computeHorizonMetrics(navSeries, t0Date);
  const asOfDate = metrics.as_of_date ?? t0Date;

  const allocated: AllocatedHolding[] = pHoldings.map((h) => ({
    symbol: h.symbol,
    yf_ticker: h.yf_ticker,
    weight_pct: Number(h.weight_pct),
    entry_price: Number(h.entry_price),
    units: Number(h.units),
  }));

  const analytics = computeHoldingsAnalytics(allocated, pricesMap, asOfDate);
  const analyticsMap = new Map(analytics.map((a) => [a.symbol, a]));

  const holdings: PortfolioCompactHolding[] = pHoldings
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

  const benchMeta = resolveBenchmarkByTicker(activeBenchmark);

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
      target_universe: p.target_universe,
      benchmark_symbol: p.benchmark_symbol,
      active_benchmark_symbol: activeBenchmark,
      active_benchmark_name: benchMeta?.displayName ?? activeBenchmark,
      created_at: p.created_at.toISOString(),
      t0_price_date: t0Date,
      initial_capital: Number(p.initial_capital),
      is_demo_seed: p.is_demo_seed,
      rejected_symbols: p.rejected_symbols_json ?? [],
      out_of_universe_symbols: p.out_of_universe_symbols_json ?? [],
    },
    metrics,
    nav_series: navSeries,
    holdings,
  };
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

export async function getLatestSyncInfo(db: AnyPgDb): Promise<{
  last_sync_at: string | null;
  status: string | null;
  tickers_requested: number;
  tickers_failed: string[];
}> {
  const [row] = await db
    .select()
    .from(syncLogs)
    .orderBy(desc(syncLogs.id))
    .limit(1);

  if (!row) {
    return {
      last_sync_at: null,
      status: null,
      tickers_requested: 0,
      tickers_failed: [],
    };
  }

  return {
    last_sync_at: (row.finished_at ?? row.started_at).toISOString(),
    status: row.status,
    tickers_requested: row.tickers_requested,
    tickers_failed: row.tickers_failed_json ?? [],
  };
}
