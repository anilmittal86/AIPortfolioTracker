import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  syncLogs,
  type RejectedSymbolAudit,
} from '@/db/schema';
import {
  computeBenchmarkWindowReturns,
  computeDailyNavSeries,
  computeHoldingsAnalytics,
  computeHorizonMetrics,
  type AllocatedHolding,
  type BenchmarkWindowReturns,
  type HorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import { NIFTY_500_BENCHMARK } from '@/lib/benchmarks';
import {
  syncIncrementalPrices,
  type SyncPricesResult,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';
import type { PortfolioValidationPreview } from '@/lib/portfolios/validator';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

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
  metrics: HorizonMetrics;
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

  // Cache resolved company names in nse_symbols
  if (preview.valid_holdings.length > 0) {
    await db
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

  // Persist verified Yahoo Finance bars into daily_prices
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

  const tickerSet = new Set<string>([NIFTY_500_BENCHMARK.yfTicker]);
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

  return { sync, portfoliosUpdated: updated };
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

  // Load Nifty 500 (^CRSLDX) price series for the pinned baseline row
  const niftyPriceMap = await loadPricesMap(db, [NIFTY_500_BENCHMARK.yfTicker]);
  const niftySeries =
    niftyPriceMap.get(NIFTY_500_BENCHMARK.yfTicker) ?? new Map<string, number>();
  const nifty500Baseline = computeBenchmarkWindowReturns(niftySeries);

  if (allPortfolios.length === 0) {
    return {
      portfolios: [],
      nifty500_baseline: nifty500Baseline,
      last_sync_at: lastSyncAt,
      latest_eod_date: nifty500Baseline.as_of_date,
      available_models: [],
    };
  }

  const portfolioIds = allPortfolios.map((p) => p.id);
  const allHoldings = await db
    .select({
      portfolio_id: portfolioHoldings.portfolio_id,
      symbol: portfolioHoldings.symbol,
      company_name: portfolioHoldings.company_name,
    })
    .from(portfolioHoldings)
    .where(inArray(portfolioHoldings.portfolio_id, portfolioIds));

  const allNavRows = await db
    .select()
    .from(portfolioNavHistory)
    .where(inArray(portfolioNavHistory.portfolio_id, portfolioIds))
    .orderBy(asc(portfolioNavHistory.trade_date));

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
  let latestNavDate: string | null = nifty500Baseline.as_of_date;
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
        metrics,
      },
      holdingTokens: pHoldings,
    };
  });

  if (params?.model && params.model !== 'ALL') {
    const modelFilter = params.model.toLowerCase();
    summaries = summaries.filter(
      (s) => s.item.model_id.toLowerCase() === modelFilter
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
      case 'itd':
      default:
        return numCmp(a.metrics.return_itd, b.metrics.return_itd);
    }
  });

  return {
    portfolios: summaries.map((s) => s.item),
    nifty500_baseline: nifty500Baseline,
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
  const pricesMap = await loadPricesMap(
    db,
    pHoldings.map((h) => h.yf_ticker),
    t0Date
  );

  const navSeries: NavHistoryPoint[] = rawNavRows.map((n) => ({
    trade_date: String(n.trade_date).slice(0, 10),
    nav: Number(n.nav),
    benchmark_nav: Number(n.benchmark_nav),
  }));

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
