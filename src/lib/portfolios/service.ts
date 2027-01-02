import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
  syncLogs,
  tickerFundamentals,
  tickerMetadata,
  type BillingSource,
  type CitedSourceItem,
  type ExcludedCandidateItem,
  type GenerationMode,
  type PromptGroupPolarity,
  type PromptGroupVisibility,
  type PublishStatus,
  type ReasoningType,
  type RejectedSymbolAudit,
} from '@/db/schema';
import {
  allocateUnitsAtT0,
  computeBenchmarkAlphaForWindows,
  computeDailyNavSeries,
  computeHoldingsAnalytics,
  computeHorizonMetrics,
  roundTo,
  validateWeights,
  type AllocatedHolding,
  type BenchmarkAlphaMetrics,
  type BenchmarkWindowReturns,
  type HorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import {
  formatDisplayModelName,
  normalizeModelFilterKey,
} from '@/lib/llm/display';
import { detectRequestedStockCount } from '@/lib/llm/router';
import {
  buildPortfolioComposition,
  classifyMarketCap,
  classifySector,
  computeCurrentDriftedWeights,
  type MarketCapBucket,
  type MarketCapSettings,
  type PortfolioCompositionSummary,
} from '@/lib/market-data/classification';
import { refreshStaleFundamentals } from '@/lib/market/fundamentals';
import {
  INDIA_INDEX_KEYS,
  OutOfUniverseTickersError,
  getIndiaRostersFreshness,
  resolveUniverseIndexKey,
  syncIndexConstituents,
  validateHoldingsUniverse,
} from '@/lib/market/index-constituents';
import {
  computeHoldingDailyTurnover,
  computePortfolioFundamentals,
  type HoldingFundamentalsData,
  type PortfolioFundamentalsSummary,
} from '@/lib/portfolios/fundamentals';
import {
  getBenchmarkMarketCapSettings,
  syncTickerMetadata,
} from '@/lib/market-data/metadata';
import {
  EOD_STALE_GAP_DAYS,
  addCalendarDays,
  calendarDaysBetween,
  formatDateInTimezone,
  hasBenchmarkJumpContamination,
  normalizeMarketTicker,
  rebackfillBenchmarkPrices,
  syncIncrementalPrices,
  toYfTicker,
  type SyncPricesResult,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';
import {
  getMarketConfig,
  getMarketConfigByBenchmark,
  normalizeMarketCode,
  type MarketCode,
  type MarketCurrency,
} from '@/lib/markets/registry';
import {
  computeMaxWeightPct,
} from '@/lib/portfolios/preview-helpers';
import {
  resolveHoldingSourcesAndReverseMap,
  sortSourcesByMatchedTickers,
  type MatchedHoldingSource,
} from '@/lib/portfolios/source-matching';
import {
  validatePortfolioCandidate,
  type PortfolioValidationPreview,
  type ValidatedHoldingPreview,
} from '@/lib/portfolios/validator';
import {
  isPubliclyVisiblePortfolio,
} from '@/lib/portfolios/visibility';
import {
  cleanGroupDisplayTitle,
  computeGroupDateStats,
  inferPromptPolarity,
  inferUniverseLabel,
} from '@/lib/prompt-groups/helpers';
import {
  listAdminPromptGroups,
  resolveOrCreatePromptGroupForLock,
  sha256PromptHash,
  type AdminPromptGroupItem,
  type NewPromptGroupInput,
} from '@/lib/prompt-groups/server';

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
  weight_rationale?: string | null;
  source_urls?: string[] | null;
  matched_sources?: MatchedHoldingSource[];
  sector?: string;
  industry?: string | null;
  market_cap_inr?: number | null;
  market_cap_local?: number | null;
  market_cap_bucket?: MarketCapBucket;
  amfi_category?: string | null;
  amfi_period?: string | null;
  current_weight_pct?: number;
  avg_daily_turnover?: number | null;
  fundamentals?: HoldingFundamentalsData | null;
}

export interface PortfolioSummaryItem {
  id: string;
  slug: string;
  title: string;
  prompt_text: string;
  prompt_group_id: string | null;
  market: MarketCode;
  currency: MarketCurrency;
  benchmark_symbol: string;
  benchmark_name: string;
  model_id: string;
  display_model_name: string;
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
  sinceInceptionPct: number | null;
  return3mPct: number | null;
  return6mPct: number | null;
  return1yPct: number | null;
  benchmarkSinceInceptionPct: number | null;
  benchmark3mPct: number | null;
  benchmark6mPct: number | null;
  benchmark1yPct: number | null;
  alphaSinceInceptionPct: number | null;
  alpha3mPct: number | null;
  alpha6mPct: number | null;
  alpha1yPct: number | null;
}

export interface PromptGroupSummaryItem {
  id: string;
  slug: string;
  display_title: string;
  canonical_prompt: string;
  prompt_hash: string;
  universe_label: string | null;
  market: MarketCode;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  visibility: PromptGroupVisibility;
  is_community: boolean;
  author_display_name: string | null;
  is_persisted: boolean;
  model_count: number;
  has_mixed_start_dates: boolean;
  min_start_date: string | null;
  max_start_date: string | null;
  latest_created_at: string | null;
  portfolios: PortfolioSummaryItem[];
}

export interface ModelFilterOption {
  id: string;
  label: string;
  count: number;
}

export interface AdminPortfolioListItem {
  id: string;
  slug: string;
  title: string;
  prompt_group_id: string | null;
  prompt_group_title: string | null;
  market: MarketCode;
  model_id: string;
  t0_price_date: string;
  created_at: string;
  is_demo_seed: boolean;
  is_hidden: boolean;
  stocks_count: number;
}

export interface AdminPortfoliosResult {
  portfolios: AdminPortfolioListItem[];
  prompt_groups: AdminPromptGroupItem[];
  last_sync_at: string | null;
}

export interface PortfolioPeerItem {
  id: string;
  slug: string;
  model_id: string;
  display_model_name: string;
  model_provider: string;
  t0_price_date: string;
  return_itd: number | null;
  alpha_itd: number | null;
  is_hidden: boolean;
  is_current: boolean;
}

export interface PortfolioPromptGroupDetail {
  id: string;
  slug: string;
  display_title: string;
  canonical_prompt: string;
  universe_label: string | null;
  market: MarketCode;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  visibility: PromptGroupVisibility;
  peers: PortfolioPeerItem[];
}

export interface PortfolioDetailResponse {
  portfolio: {
    id: string;
    slug: string;
    title: string;
    prompt_text: string;
    prompt_group_id: string | null;
    market: MarketCode;
    currency: MarketCurrency;
    benchmark_name: string;
    model_id: string;
    display_model_name: string;
    model_provider: string;
    web_search_enabled: boolean;
    generation_mode: 'api_web_search' | 'manual_import';
    benchmark_symbol: string;
    created_at: string;
    t0_price_date: string;
    initial_capital: number;
    is_demo_seed: boolean;
    is_hidden: boolean;
    owner_user_id: string | null;
    author_display_name: string | null;
    publish_status: PublishStatus | null;
    rejected_symbols: RejectedSymbolAudit[];
    methodology_notes: string[] | null;
    reasoning_trace: string | null;
    reasoning_type: ReasoningType | null;
    cited_sources: CitedSourceItem[] | null;
    search_queries: string[] | null;
    excluded_candidates: ExcludedCandidateItem[] | null;
    limitations: string[] | null;
  };
  source_matched_tickers?: Record<string, string[]>;
  is_hidden_view: boolean;
  is_owner: boolean;
  metrics: HorizonMetrics;
  alpha_metrics: BenchmarkAlphaMetrics;
  prompt_group: PortfolioPromptGroupDetail | null;
  composition: PortfolioCompositionSummary;
  portfolio_fundamentals?: PortfolioFundamentalsSummary;
  classification_settings: MarketCapSettings;
  holdings: PortfolioHoldingItem[];
}

export interface ListPortfoliosResult {
  portfolios: PortfolioSummaryItem[];
  prompt_groups: PromptGroupSummaryItem[];
  available_universes: string[];
  available_model_options: ModelFilterOption[];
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
  const market = normalizeMarketCode(preview.market);
  const marketCfg = getMarketConfig(market);
  if (preview.valid_holdings.length > 0) {
    if (market === 'IN') {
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
    } else {
      await executor
        .insert(tickerMetadata)
        .values(
          preview.valid_holdings.map((h) => ({
            symbol: h.yf_ticker,
            company_name: h.company_name,
            market: marketCfg.code,
            currency: marketCfg.currency,
          }))
        )
        .onConflictDoUpdate({
          target: tickerMetadata.symbol,
          set: {
            company_name: sql`COALESCE(excluded.company_name, ${tickerMetadata.company_name})`,
            market: sql`excluded.market`,
            currency: sql`excluded.currency`,
          },
        });
    }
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
  market?: MarketCode;
  universe_label?: string | null;
  benchmark_index?: string | null;
  t0_price_date?: string | null;
  benchmark_symbol?: string;
  benchmark_entry_price?: number | null;
  rejected_symbols?: RejectedSymbolAudit[];
  methodology_notes?: string[] | null;
  reasoning_trace?: string | null;
  reasoning_type?: ReasoningType | null;
  cited_sources?: CitedSourceItem[] | null;
  search_queries?: string[] | null;
  excluded_candidates?: ExcludedCandidateItem[] | null;
  limitations?: string[] | null;
  holdings: Array<{
    symbol: string;
    yf_ticker?: string;
    company_name?: string;
    weight_pct: number;
    entry_price?: number;
    units?: number;
    rationale: string;
    weight_rationale?: string | null;
    source_urls?: string[] | null;
  }>;
}

export async function prepareLockPreviewFromSnapshot(
  db: AnyPgDb,
  input: LockSnapshotInput,
  options?: { yahooClient?: YahooChartClient; todayIso?: string; now?: Date }
): Promise<PortfolioValidationPreview> {
  const market = input.market
    ? normalizeMarketCode(input.market)
    : input.benchmark_symbol
      ? getMarketConfigByBenchmark(input.benchmark_symbol).code
      : 'IN';
  const marketCfg = getMarketConfig(market);
  const benchmarkTicker = input.benchmark_symbol || marketCfg.benchmarkSymbol;
  const initialCapital = marketCfg.initialCapital;
  const now = options?.now ?? new Date();
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketCfg.timezone);

  if (input.t0_price_date) {
    const t0Date = input.t0_price_date.slice(0, 10);
    const normalizedHoldings = input.holdings.map((h) => {
      const symbol = normalizeMarketTicker(h.symbol, market);
      return {
        symbol,
        yf_ticker:
          h.yf_ticker?.trim().toUpperCase() || toYfTicker(symbol, market),
        company_name: h.company_name?.trim() || '',
        weight_pct: roundTo(h.weight_pct, 4),
        rationale: h.rationale.trim() || 'Model selection',
        weight_rationale: h.weight_rationale ?? null,
        source_urls: h.source_urls ?? null,
      };
    });

    const weightValidation = validateWeights(normalizedHoldings);
    const allTickers = [
      ...normalizedHoldings.map((h) => h.yf_ticker),
      benchmarkTicker,
    ];
    const windowStart = addCalendarDays(t0Date, -14);

    const [cachedPrices, nameMap] = await Promise.all([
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
      market === 'IN'
        ? db
            .select()
            .from(nseSymbols)
            .where(
              inArray(
                nseSymbols.symbol,
                normalizedHoldings.map((h) => h.symbol)
              )
            )
            .then((rows) => new Map(rows.map((n) => [n.symbol, n.company_name])))
        : db
            .select({
              symbol: tickerMetadata.symbol,
              company_name: tickerMetadata.company_name,
            })
            .from(tickerMetadata)
            .where(
              inArray(
                tickerMetadata.symbol,
                normalizedHoldings.map((h) => h.yf_ticker)
              )
            )
            .then((rows) => {
              const map = new Map<string, string>();
              for (const r of rows) {
                if (r.company_name) map.set(r.symbol, r.company_name);
              }
              return map;
            }),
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
        initialCapital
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
          weight_rationale: h.weight_rationale ?? null,
          source_urls: h.source_urls ?? null,
        }));

      const blockingErrors = weightValidation.valid
        ? []
        : [...weightValidation.errors];
      const universeIndexKey = resolveUniverseIndexKey({
        universeLabel: input.universe_label,
        benchmarkIndex: input.benchmark_index,
        prompt: input.prompt_text,
        market: marketCfg.code,
      });
      const universeCheck = await validateHoldingsUniverse(db, {
        indexKey: universeIndexKey,
        holdings: validHoldings,
      });
      if (universeCheck.status === 'failed' && universeCheck.indexLabel) {
        blockingErrors.push(
          `Cannot lock: ${universeCheck.violations.length} ticker(s) are not constituents of ${universeCheck.indexLabel}.`
        );
      }

      return {
        title: input.title.trim(),
        prompt_text: input.prompt_text.trim(),
        model_id: input.model_id.trim(),
        model_provider: input.model_provider.trim(),
        web_search_enabled: input.web_search_enabled,
        generation_mode: input.generation_mode,
        market: marketCfg.code,
        currency: marketCfg.currency,
        benchmark_symbol: benchmarkTicker,
        benchmark_entry_price: benchmarkCached.adjClose,
        t0_price_date: benchmarkCached.tradeDate,
        initial_capital: initialCapital,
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
        can_lock: blockingErrors.length === 0 && validHoldings.length > 0,
        blocking_errors: blockingErrors,
        universeCheck,
        fetched_bars: [],
        methodology_notes: input.methodology_notes ?? null,
        reasoning_trace: input.reasoning_trace ?? null,
        reasoning_type: input.reasoning_type ?? null,
        cited_sources: input.cited_sources ?? null,
        search_queries: input.search_queries ?? null,
        excluded_candidates: input.excluded_candidates ?? null,
        limitations: input.limitations ?? null,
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
      market: marketCfg.code,
      universe_label: input.universe_label ?? null,
      benchmark_index: input.benchmark_index ?? null,
      holdings: input.holdings.map((h) => ({
        symbol: h.symbol,
        weight_pct: h.weight_pct,
        rationale: h.rationale,
        ...(h.weight_rationale !== undefined
          ? { weight_rationale: h.weight_rationale }
          : {}),
        ...(h.source_urls !== undefined ? { source_urls: h.source_urls } : {}),
      })),
      methodology_notes: input.methodology_notes ?? null,
      reasoning_trace: input.reasoning_trace ?? null,
      reasoning_type: input.reasoning_type ?? null,
      cited_sources: input.cited_sources ?? null,
      search_queries: input.search_queries ?? null,
      excluded_candidates: input.excluded_candidates ?? null,
      limitations: input.limitations ?? null,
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
  preview: PortfolioValidationPreview,
  groupOptions?: {
    prompt_group_id?: string | null;
    new_prompt_group?: NewPromptGroupInput | null;
    owner_user_id?: string | null;
    generation_job_id?: string | null;
    billing_source?: BillingSource;
  }
): Promise<{
  id: string;
  slug: string;
  title: string;
  t0_price_date: string;
  holdings_count: number;
  prompt_group_id: string | null;
}> {
  const marketForCheck = normalizeMarketCode(
    preview.market ?? getMarketConfigByBenchmark(preview.benchmark_symbol).code
  );
  let resolvedUniverseLabel =
    groupOptions?.new_prompt_group?.universe_label ?? null;
  if (!resolvedUniverseLabel && groupOptions?.prompt_group_id) {
    const [existingGroup] = await db
      .select({ universe_label: promptGroups.universe_label })
      .from(promptGroups)
      .where(eq(promptGroups.id, groupOptions.prompt_group_id))
      .limit(1);
    resolvedUniverseLabel = existingGroup?.universe_label ?? null;
  }
  const indexKeyForLock = resolveUniverseIndexKey({
    universeLabel: resolvedUniverseLabel,
    prompt: preview.prompt_text,
    market: marketForCheck,
  });
  const lockUniverseCheck = await validateHoldingsUniverse(db, {
    indexKey: indexKeyForLock,
    holdings: preview.valid_holdings,
  });
  if (
    lockUniverseCheck.status === 'failed' &&
    lockUniverseCheck.indexKey &&
    lockUniverseCheck.indexLabel
  ) {
    throw new OutOfUniverseTickersError({
      violations: lockUniverseCheck.violations,
      indexKey: lockUniverseCheck.indexKey,
      indexLabel: lockUniverseCheck.indexLabel,
    });
  }

  if (!preview.can_lock || !preview.t0_price_date) {
    throw new Error(
      `Portfolio cannot be locked: ${preview.blocking_errors.join('; ') || 'missing T0 price date'}`
    );
  }

  const t0Date = preview.t0_price_date;
  const ownerUserId = groupOptions?.owner_user_id ?? null;
  const generationJobId = groupOptions?.generation_job_id ?? null;
  const billingSource: BillingSource =
    groupOptions?.billing_source ?? 'platform';

  return db.transaction(async (tx) => {
    const slug = await generateUniqueSlug(tx, preview.title);
    await upsertMarketData(tx, preview);

    const marketCfg = getMarketConfig(
      preview.market ?? getMarketConfigByBenchmark(preview.benchmark_symbol).code
    );
    const promptGroupId = await resolveOrCreatePromptGroupForLock(tx, {
      prompt_text: preview.prompt_text,
      portfolio_title: preview.title,
      holdings_count: preview.valid_holdings.length,
      market: marketCfg.code,
      owner_user_id: ownerUserId,
      explicit_group_id: groupOptions?.prompt_group_id ?? null,
      new_group: groupOptions?.new_prompt_group ?? null,
    });

    const [created] = await tx
      .insert(portfolios)
      .values({
        slug,
        title: preview.title,
        prompt_text: preview.prompt_text,
        prompt_group_id: promptGroupId,
        owner_user_id: ownerUserId,
        generation_job_id: generationJobId,
        billing_source: billingSource,
        model_id: preview.model_id,
        model_provider: preview.model_provider,
        web_search_enabled: preview.web_search_enabled,
        generation_mode: preview.generation_mode,
        market: marketCfg.code,
        currency: marketCfg.currency,
        benchmark_symbol: preview.benchmark_symbol,
        t0_price_date: t0Date,
        initial_capital: preview.initial_capital.toFixed(2),
        rejected_symbols_json: preview.rejected_symbols,
        is_demo_seed: false,
        methodology_notes:
          preview.methodology_notes && preview.methodology_notes.length > 0
            ? preview.methodology_notes
            : null,
        reasoning_trace: preview.reasoning_trace?.trim() || null,
        reasoning_type: preview.reasoning_trace?.trim()
          ? (preview.reasoning_type ?? null)
          : null,
        cited_sources:
          preview.cited_sources && preview.cited_sources.length > 0
            ? preview.cited_sources
            : null,
        search_queries:
          preview.search_queries && preview.search_queries.length > 0
            ? preview.search_queries
            : null,
        excluded_candidates:
          preview.excluded_candidates && preview.excluded_candidates.length > 0
            ? preview.excluded_candidates
            : null,
        limitations:
          preview.limitations && preview.limitations.length > 0
            ? preview.limitations
            : null,
      })
      .returning({
        id: portfolios.id,
        slug: portfolios.slug,
        title: portfolios.title,
        t0_price_date: portfolios.t0_price_date,
        prompt_group_id: portfolios.prompt_group_id,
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
        weight_rationale: h.weight_rationale?.trim() || null,
        source_urls:
          Array.isArray(h.source_urls) && h.source_urls.length > 0
            ? h.source_urls.slice(0, 2)
            : null,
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
      prompt_group_id: created.prompt_group_id ?? null,
    };
  });
}

export async function listAdminPortfolios(
  db: AnyPgDb
): Promise<AdminPortfoliosResult> {
  const [portfolioRows, holdingCounts, latestLogs, promptGroupList] =
    await Promise.all([
      db
        .select({
          id: portfolios.id,
          slug: portfolios.slug,
          title: portfolios.title,
          prompt_group_id: portfolios.prompt_group_id,
          market: portfolios.market,
          model_id: portfolios.model_id,
          t0_price_date: portfolios.t0_price_date,
          is_demo_seed: portfolios.is_demo_seed,
          is_hidden: portfolios.is_hidden,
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
      listAdminPromptGroups(db),
    ]);

  const countMap = new Map<string, number>();
  for (const row of holdingCounts) {
    countMap.set(row.portfolio_id, Number(row.count));
  }
  const groupTitleMap = new Map<string, string>(
    promptGroupList.map((g) => [g.id, g.display_title])
  );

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
      prompt_group_id: p.prompt_group_id,
      prompt_group_title: p.prompt_group_id
        ? (groupTitleMap.get(p.prompt_group_id) ?? null)
        : null,
      market: normalizeMarketCode(p.market),
      model_id: p.model_id,
      t0_price_date: String(p.t0_price_date).slice(0, 10),
      created_at: p.created_at.toISOString(),
      is_demo_seed: p.is_demo_seed,
      is_hidden: p.is_hidden,
      stocks_count: countMap.get(p.id) ?? 0,
    })),
    prompt_groups: promptGroupList,
    last_sync_at: lastSyncAt,
  };
}

export async function refreshAllPortfoliosAndPrices(
  db: AnyPgDb,
  options?: {
    market?: MarketCode;
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
    forceBenchmarkRebackfill?: boolean;
    now?: Date;
  }
): Promise<{
  sync: SyncPricesResult;
  portfoliosUpdated: number;
  benchmarkRebackfilled: boolean;
}> {
  const rawPortfolios = await db.select().from(portfolios);
  const allHoldings = await db.select().from(portfolioHoldings);
  const targetPortfolios = options?.market
    ? rawPortfolios.filter((p) => normalizeMarketCode(p.market) === options.market)
    : rawPortfolios;

  const marketsToSync: MarketCode[] = options?.market
    ? [options.market]
    : Array.from(
        new Set(targetPortfolios.map((p) => normalizeMarketCode(p.market)))
      );
  if (marketsToSync.length === 0) {
    marketsToSync.push('IN');
  }

  const holdingsByPortfolio = new Map<string, typeof allHoldings>();
  for (const h of allHoldings) {
    const arr = holdingsByPortfolio.get(h.portfolio_id) ?? [];
    arr.push(h);
    holdingsByPortfolio.set(h.portfolio_id, arr);
  }

  let benchmarkRebackfilled = false;
  let totalRowsUpserted = 0;
  let totalRequested = 0;
  let totalSucceeded = 0;
  const allFailed: string[] = [];
  let latestTradeDate: string | null = null;
  let lastSyncLogId = 0;
  let updated = 0;
  const allEquityTickers = new Map<string, MarketCode>();

  for (const market of marketsToSync) {
    const marketCfg = getMarketConfig(market);
    const benchmarkTicker = marketCfg.benchmarkSymbol;
    const marketPortfolios = targetPortfolios.filter(
      (p) => normalizeMarketCode(p.market) === market
    );
    const equityTickers = new Set<string>();
    for (const p of marketPortfolios) {
      for (const h of holdingsByPortfolio.get(p.id) ?? []) {
        equityTickers.add(h.yf_ticker);
        if (!allEquityTickers.has(h.yf_ticker)) {
          allEquityTickers.set(h.yf_ticker, market);
        }
      }
    }

    const shouldRebackfill =
      Boolean(options?.forceBenchmarkRebackfill) ||
      (await hasBenchmarkJumpContamination(db, benchmarkTicker, 12));

    let marketBenchmarkRows = 0;
    let marketBenchmarkLatest: string | null = null;

    if (shouldRebackfill) {
      const backfill = await rebackfillBenchmarkPrices(db, benchmarkTicker, 430, {
        client: options?.yahooClient,
        todayIso: options?.todayIso,
        retryDelayMs: options?.retryDelayMs,
        now: options?.now,
        market,
      });
      benchmarkRebackfilled = true;
      marketBenchmarkRows = backfill.rowsInserted;
      marketBenchmarkLatest = backfill.latestTradeDate;
    }

    const syncTickers = shouldRebackfill
      ? Array.from(equityTickers)
      : Array.from(new Set<string>([benchmarkTicker, ...equityTickers]));

    if (syncTickers.length > 0) {
      const incremental = await syncIncrementalPrices(db, syncTickers, {
        client: options?.yahooClient,
        todayIso: options?.todayIso,
        batchDelayMs: options?.batchDelayMs ?? 150,
        retryDelayMs: options?.retryDelayMs,
        now: options?.now,
        market,
      });
      lastSyncLogId = incremental.syncLogId;
      totalRequested += incremental.tickersRequested + (shouldRebackfill ? 1 : 0);
      totalSucceeded += incremental.tickersSucceeded + (shouldRebackfill ? 1 : 0);
      allFailed.push(...incremental.tickersFailed);
      totalRowsUpserted += incremental.rowsUpserted + marketBenchmarkRows;
      const bestDate =
        marketBenchmarkLatest &&
        (!incremental.latestTradeDate ||
          marketBenchmarkLatest > incremental.latestTradeDate)
          ? marketBenchmarkLatest
          : incremental.latestTradeDate;
      if (bestDate && (!latestTradeDate || bestDate > latestTradeDate)) {
        latestTradeDate = bestDate;
      }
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
      lastSyncLogId = logRow.id;
      totalRequested += 1;
      totalSucceeded += 1;
      totalRowsUpserted += marketBenchmarkRows;
      if (
        marketBenchmarkLatest &&
        (!latestTradeDate || marketBenchmarkLatest > latestTradeDate)
      ) {
        latestTradeDate = marketBenchmarkLatest;
      }
    }

    if (marketPortfolios.length > 0) {
      const neededTickers = Array.from(
        new Set<string>([benchmarkTicker, ...equityTickers])
      );
      const minT0 = marketPortfolios
        .map((p) => String(p.t0_price_date).slice(0, 10))
        .sort()[0];
      const pricesMap = await loadPricesMap(
        db,
        neededTickers,
        addCalendarDays(minT0, -14)
      );

      for (const p of marketPortfolios) {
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
          benchmarkTicker: p.benchmark_symbol || benchmarkTicker,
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
    }

    // Non-blocking stale-only metadata pass scoped per market
    if (!options?.yahooClient && equityTickers.size > 0) {
      await syncTickerMetadata(db, Array.from(equityTickers), { market }).catch(
        (err) => {
          console.warn(
            JSON.stringify({
              event: 'post_sync_metadata_error',
              market,
              error: err instanceof Error ? err.message : String(err ?? ''),
            })
          );
        }
      );
    }
  }

  // Non-blocking 7-day fundamentals hydration across all synced markets (capped per cron run)
  if (!options?.yahooClient && allEquityTickers.size > 0) {
    const fundamentalsTargets = Array.from(allEquityTickers.entries()).map(
      ([yfTicker, market]) => ({ yfTicker, market })
    );
    await refreshStaleFundamentals(db, fundamentalsTargets, {
      maxBatch: 60,
    }).catch((err) => {
      console.warn(
        JSON.stringify({
          event: 'post_sync_fundamentals_error',
          error: err instanceof Error ? err.message : String(err ?? ''),
        })
      );
    });
  }

  // Non-blocking lazy constituent roster refresh (> 7 days old)
  if (!options?.yahooClient) {
    try {
      const freshness = await getIndiaRostersFreshness(db);
      if (freshness.needsRefresh) {
        await syncIndexConstituents(db, INDIA_INDEX_KEYS);
      }
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: 'post_sync_index_constituents_error',
          error: err instanceof Error ? err.message : String(err ?? ''),
        })
      );
    }
  }

  return {
    sync: {
      syncLogId: lastSyncLogId,
      tickersRequested: totalRequested,
      tickersSucceeded: totalSucceeded,
      tickersFailed: allFailed,
      rowsUpserted: totalRowsUpserted,
      latestTradeDate,
    },
    portfoliosUpdated: updated,
    benchmarkRebackfilled,
  };
}

export async function listPortfoliosSummary(
  db: AnyPgDb,
  params?: {
    model?: string;
    search?: string;
    sort?: string;
    dir?: 'asc' | 'desc';
    includeHidden?: boolean;
  }
): Promise<ListPortfoliosResult> {
  const [rawPortfolios, allGroupRows, latestLogs] = await Promise.all([
    db.select().from(portfolios).orderBy(desc(portfolios.created_at)),
    db.select().from(promptGroups),
    db.select().from(syncLogs).orderBy(desc(syncLogs.id)).limit(1),
  ]);

  const groupRowMap = new Map(allGroupRows.map((g) => [g.id, g]));
  const includeHidden = Boolean(params?.includeHidden);

  // Centralized visibility enforcement: filter BEFORE computing models, universes, counts, or search.
  const allPortfolios = includeHidden
    ? rawPortfolios
    : rawPortfolios.filter((p) => {
    const group = p.prompt_group_id
      ? (groupRowMap.get(p.prompt_group_id) ?? null)
      : {
          visibility: 'public' as const,
          owner_user_id: p.owner_user_id ?? null,
          publish_status: 'private' as const,
        };
    return isPubliclyVisiblePortfolio(p, group);
      });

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
      prompt_groups: [],
      available_universes: [],
      available_model_options: [],
      nifty500_baseline: emptyBaseline(null),
      last_sync_at: lastSyncAt,
      latest_eod_date: null,
      available_models: [],
    };
  }

  const portfolioIds = allPortfolios.map((p) => p.id);
  const minT0 = allPortfolios
    .map((p) => String(p.t0_price_date).slice(0, 10))
    .sort()[0];
  const benchmarkMinDate = addCalendarDays(minT0, -14);

  const benchmarkTickersNeeded = Array.from(
    new Set(
      allPortfolios.map(
        (p) => p.benchmark_symbol || getMarketConfig(p.market).benchmarkSymbol
      )
    )
  );

  const [allHoldings, allNavRows, benchmarkPricesMap] = await Promise.all([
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
    loadPricesMap(db, benchmarkTickersNeeded, benchmarkMinDate),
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

  const modelOptionBuckets = new Map<
    string,
    { id: string; label: string; count: number }
  >();
  for (const p of allPortfolios) {
    const key = normalizeModelFilterKey(p.model_id);
    if (!key) continue;
    const existing = modelOptionBuckets.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      modelOptionBuckets.set(key, {
        id: key,
        label: formatDisplayModelName(p.model_id),
        count: 1,
      });
    }
  }
  const availableModelOptions = Array.from(modelOptionBuckets.values()).sort(
    (a, b) => a.label.localeCompare(b.label)
  );

  let summaries: Array<{
    item: PortfolioSummaryItem;
    holdingTokens: Array<{ symbol: string; company_name: string }>;
  }> = allPortfolios.map((p) => {
    const market = normalizeMarketCode(p.market);
    const marketCfg = getMarketConfig(market);
    const benchmarkSym = p.benchmark_symbol || marketCfg.benchmarkSymbol;
    const benchSeriesMap =
      benchmarkPricesMap.get(benchmarkSym) ?? new Map<string, number>();
    const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
    const t0Date = String(p.t0_price_date).slice(0, 10);
    const navSeries = navByPortfolio.get(p.id) ?? [];
    const metrics = computeHorizonMetrics(navSeries, t0Date);
    const alpha = computeBenchmarkAlphaForWindows({
      t0Date,
      asOfDate: metrics.as_of_date,
      elapsedDays: metrics.elapsed_days,
      returns: {
        itd: metrics.return_itd,
        r3m: metrics.return_3m,
        r6m: metrics.return_6m,
        r1y: metrics.return_1y,
      },
      benchmarkPrices: benchSeriesMap,
    });

    return {
      item: {
        id: p.id,
        slug: p.slug,
        title: p.title,
        prompt_text: p.prompt_text,
        prompt_group_id: p.prompt_group_id ?? null,
        market,
        currency:
          (p.currency?.toUpperCase() === 'USD' ? 'USD' : marketCfg.currency) as MarketCurrency,
        benchmark_symbol: benchmarkSym,
        benchmark_name: marketCfg.benchmarkName,
        model_id: p.model_id,
        display_model_name: formatDisplayModelName(p.model_id),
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
        sinceInceptionPct: metrics.return_itd,
        return3mPct: metrics.return_3m,
        return6mPct: metrics.return_6m,
        return1yPct: metrics.return_1y,
        benchmarkSinceInceptionPct: alpha.benchmarkSinceInceptionPct,
        benchmark3mPct: alpha.benchmark3mPct,
        benchmark6mPct: alpha.benchmark6mPct,
        benchmark1yPct: alpha.benchmark1yPct,
        alphaSinceInceptionPct: alpha.alphaSinceInceptionPct,
        alpha3mPct: alpha.alpha3mPct,
        alpha6mPct: alpha.alpha6mPct,
        alpha1yPct: alpha.alpha1yPct,
      },
      holdingTokens: pHoldings,
    };
  });

  if (params?.model && params.model !== 'ALL') {
    const modelFilter = params.model.trim().toLowerCase();
    const filterKey = normalizeModelFilterKey(params.model);
    summaries = summaries.filter(
      (s) =>
        s.item.model_id.trim().toLowerCase() === modelFilter ||
        normalizeModelFilterKey(s.item.model_id) === filterKey
    );
  }

  if (params?.search && params.search.trim().length > 0) {
    const q = params.search.trim().toLowerCase();
    summaries = summaries.filter(
      (s) =>
        s.item.title.toLowerCase().includes(q) ||
        s.item.prompt_text.toLowerCase().includes(q) ||
        s.item.display_model_name.toLowerCase().includes(q) ||
        s.item.model_id.toLowerCase().includes(q) ||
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
        cmp = a.display_model_name.localeCompare(b.display_model_name) * dir;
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

    if (cmp !== 0) return cmp;
    if (a.t0_price_date !== b.t0_price_date) {
      return b.t0_price_date.localeCompare(a.t0_price_date);
    }
    return b.created_at.localeCompare(a.created_at);
  });

  const groupBuckets = new Map<
    string,
    {
      persisted: (typeof allGroupRows)[number] | null;
      items: PortfolioSummaryItem[];
    }
  >();

  for (const s of summaries) {
    const persisted =
      s.item.prompt_group_id !== null
        ? (groupRowMap.get(s.item.prompt_group_id) ?? null)
        : null;
    const key = persisted ? `pg:${persisted.id}` : `solo:${s.item.id}`;
    const existing = groupBuckets.get(key);
    if (existing) {
      existing.items.push(s.item);
    } else {
      groupBuckets.set(key, { persisted, items: [s.item] });
    }
  }

  const promptGroupItems: PromptGroupSummaryItem[] = Array.from(
    groupBuckets.values()
  ).map(({ persisted, items }) => {
    const dateStats = computeGroupDateStats(items.map((p) => p.t0_price_date));
    const latestCreatedAt = items
      .map((p) => p.created_at)
      .sort()
      .at(-1) ?? null;

    if (persisted) {
      return {
        id: persisted.id,
        slug: persisted.slug,
        display_title: persisted.display_title,
        canonical_prompt: persisted.canonical_prompt,
        prompt_hash: persisted.prompt_hash,
        universe_label: persisted.universe_label,
        market: normalizeMarketCode(persisted.market),
        target_stock_count: persisted.target_stock_count,
        polarity: persisted.polarity,
        visibility: persisted.visibility,
        is_community:
          persisted.owner_user_id != null &&
          persisted.publish_status === 'approved',
        author_display_name:
          persisted.owner_user_id != null
            ? (persisted.author_display_name ?? null)
            : null,
        is_persisted: true,
        model_count: items.length,
        has_mixed_start_dates: dateStats.hasMixedStartDates,
        min_start_date: dateStats.minStartDate,
        max_start_date: dateStats.maxStartDate,
        latest_created_at: latestCreatedAt,
        portfolios: items,
      };
    }

    const solo = items[0];
    const cleanTitle = cleanGroupDisplayTitle(solo.title, solo.prompt_text);
    return {
      id: `virtual-${solo.id}`,
      slug: solo.slug,
      display_title: cleanTitle,
      canonical_prompt: solo.prompt_text,
      prompt_hash: sha256PromptHash(solo.prompt_text, solo.market),
      universe_label: inferUniverseLabel(solo.prompt_text, solo.title),
      market: solo.market,
      target_stock_count:
        detectRequestedStockCount(solo.prompt_text) ?? solo.stocks_count,
      polarity: inferPromptPolarity(solo.prompt_text, solo.title),
      visibility: 'public',
      is_community: false,
      author_display_name: null,
      is_persisted: false,
      model_count: items.length,
      has_mixed_start_dates: false,
      min_start_date: dateStats.minStartDate,
      max_start_date: dateStats.maxStartDate,
      latest_created_at: latestCreatedAt,
      portfolios: items,
    };
  });

  // Default order: multi-model groups first (recent activity, then model count), then single-model groups
  promptGroupItems.sort((a, b) => {
    const multiCmp = Number(b.model_count > 1) - Number(a.model_count > 1);
    if (multiCmp !== 0) return multiCmp;
    const dateCmp = (b.max_start_date ?? '').localeCompare(
      a.max_start_date ?? ''
    );
    if (dateCmp !== 0) return dateCmp;
    if (a.model_count !== b.model_count) return b.model_count - a.model_count;
    return (b.latest_created_at ?? '').localeCompare(a.latest_created_at ?? '');
  });

  const universeSet = new Set<string>();
  for (const g of promptGroupItems) {
    if (g.universe_label) universeSet.add(g.universe_label);
  }
  const availableUniverses = Array.from(universeSet).sort();

  return {
    portfolios: summaries.map((s) => s.item),
    prompt_groups: promptGroupItems,
    available_universes: availableUniverses,
    available_model_options: availableModelOptions,
    nifty500_baseline: emptyBaseline(latestNavDate),
    last_sync_at: lastSyncAt,
    latest_eod_date: latestNavDate,
    available_models: allModels,
  };
}

export async function getPortfolioDetail(
  db: AnyPgDb,
  slug: string,
  options?: { includeHidden?: boolean; viewerUserId?: string | null }
): Promise<PortfolioDetailResponse | null> {
  const [p] = await db
    .select()
    .from(portfolios)
    .where(eq(portfolios.slug, slug));
  if (!p) return null;

  const [pHoldings, rawNavRows, groupRow, siblingRowsRaw] = await Promise.all([
    db
      .select()
      .from(portfolioHoldings)
      .where(eq(portfolioHoldings.portfolio_id, p.id)),
    db
      .select()
      .from(portfolioNavHistory)
      .where(eq(portfolioNavHistory.portfolio_id, p.id))
      .orderBy(asc(portfolioNavHistory.trade_date)),
    p.prompt_group_id
      ? db
          .select()
          .from(promptGroups)
          .where(eq(promptGroups.id, p.prompt_group_id))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    p.prompt_group_id
      ? db
          .select({
            id: portfolios.id,
            slug: portfolios.slug,
            owner_user_id: portfolios.owner_user_id,
            model_id: portfolios.model_id,
            model_provider: portfolios.model_provider,
            t0_price_date: portfolios.t0_price_date,
            is_hidden: portfolios.is_hidden,
            created_at: portfolios.created_at,
          })
          .from(portfolios)
          .where(eq(portfolios.prompt_group_id, p.prompt_group_id))
      : Promise.resolve([]),
  ]);

  const effectiveGroup = groupRow ?? {
    visibility: 'public' as const,
    owner_user_id: p.owner_user_id ?? null,
    publish_status: 'private' as const,
  };
  const isVisiblePublicly = isPubliclyVisiblePortfolio(p, effectiveGroup);
  const isOwner = Boolean(
    options?.viewerUserId &&
      p.owner_user_id &&
      p.owner_user_id === options.viewerUserId
  );
  if (!isVisiblePublicly && !options?.includeHidden && !isOwner) {
    return null;
  }

  const siblingRows = options?.includeHidden
    ? siblingRowsRaw
    : isOwner
      ? siblingRowsRaw.filter(
          (s) =>
            isPubliclyVisiblePortfolio(s, effectiveGroup) ||
            (s.owner_user_id != null &&
              s.owner_user_id === options?.viewerUserId)
        )
      : siblingRowsRaw.filter((s) =>
          isPubliclyVisiblePortfolio(s, effectiveGroup)
        );

  const t0Date = String(p.t0_price_date).slice(0, 10);
  const navSeries: NavHistoryPoint[] = rawNavRows.map((n) => ({
    trade_date: String(n.trade_date).slice(0, 10),
    nav: Number(n.nav),
    benchmark_nav: Number(n.benchmark_nav),
  }));

  const metrics = computeHorizonMetrics(navSeries, t0Date);
  const asOfDate = metrics.as_of_date ?? t0Date;

  const siblingIds = siblingRows
    .map((s) => s.id)
    .filter((id) => id !== p.id);
  const minBenchT0 = [
    t0Date,
    ...siblingRows.map((s) => String(s.t0_price_date).slice(0, 10)),
  ].sort()[0];

  const market = normalizeMarketCode(p.market);
  const marketCfg = getMarketConfig(market);
  const portfolioBenchmarkSym = p.benchmark_symbol || marketCfg.benchmarkSymbol;

  const [
    pricesMap,
    benchmarkPricesMap,
    peerNavRows,
    metaRows,
    fundamentalsRows,
    marketCapSettings,
  ] = await Promise.all([
    loadLatestPricesMap(
      db,
      pHoldings.map((h) => h.yf_ticker),
      asOfDate
    ),
    loadPricesMap(
      db,
      [portfolioBenchmarkSym],
      addCalendarDays(minBenchT0, -14)
    ),
    siblingIds.length > 0
      ? db
          .select()
          .from(portfolioNavHistory)
          .where(inArray(portfolioNavHistory.portfolio_id, siblingIds))
          .orderBy(asc(portfolioNavHistory.trade_date))
      : Promise.resolve([]),
    pHoldings.length > 0
      ? db
          .select()
          .from(tickerMetadata)
          .where(
            inArray(
              tickerMetadata.symbol,
              pHoldings.map((h) => h.yf_ticker)
            )
          )
      : Promise.resolve([]),
    pHoldings.length > 0
      ? db
          .select()
          .from(tickerFundamentals)
          .where(
            inArray(
              tickerFundamentals.yf_ticker,
              pHoldings.map((h) => h.yf_ticker)
            )
          )
      : Promise.resolve([]),
    getBenchmarkMarketCapSettings(db),
  ]);

  const metaByTicker = new Map(metaRows.map((m) => [m.symbol, m]));
  const fundamentalsByTicker = new Map(
    fundamentalsRows.map((f) => [f.yf_ticker, f])
  );

  const benchSeriesMap =
    benchmarkPricesMap.get(portfolioBenchmarkSym) ??
    new Map<string, number>();

  const alphaMetrics = computeBenchmarkAlphaForWindows({
    t0Date,
    asOfDate: metrics.as_of_date,
    elapsedDays: metrics.elapsed_days,
    returns: {
      itd: metrics.return_itd,
      r3m: metrics.return_3m,
      r6m: metrics.return_6m,
      r1y: metrics.return_1y,
    },
    benchmarkPrices: benchSeriesMap,
  });

  const peerNavByPortfolio = new Map<string, NavHistoryPoint[]>();
  for (const n of peerNavRows) {
    const arr = peerNavByPortfolio.get(n.portfolio_id) ?? [];
    arr.push({
      trade_date: String(n.trade_date).slice(0, 10),
      nav: Number(n.nav),
      benchmark_nav: Number(n.benchmark_nav),
    });
    peerNavByPortfolio.set(n.portfolio_id, arr);
  }

  let promptGroupDetail: PortfolioPromptGroupDetail | null = null;
  if (groupRow) {
    const peers: PortfolioPeerItem[] = siblingRows
      .map((s) => {
        const sT0 = String(s.t0_price_date).slice(0, 10);
        const sMetrics =
          s.id === p.id
            ? metrics
            : computeHorizonMetrics(peerNavByPortfolio.get(s.id) ?? [], sT0);
        const sAlpha =
          s.id === p.id
            ? alphaMetrics
            : computeBenchmarkAlphaForWindows({
                t0Date: sT0,
                asOfDate: sMetrics.as_of_date,
                elapsedDays: sMetrics.elapsed_days,
                returns: {
                  itd: sMetrics.return_itd,
                  r3m: sMetrics.return_3m,
                  r6m: sMetrics.return_6m,
                  r1y: sMetrics.return_1y,
                },
                benchmarkPrices: benchSeriesMap,
              });
        return {
          id: s.id,
          slug: s.slug,
          model_id: s.model_id,
          display_model_name: formatDisplayModelName(s.model_id),
          model_provider: s.model_provider,
          t0_price_date: sT0,
          return_itd: sMetrics.return_itd,
          alpha_itd: sAlpha.alphaSinceInceptionPct,
          is_hidden: s.is_hidden,
          is_current: s.id === p.id,
        };
      })
      .sort((a, b) => {
        if (a.return_itd === null && b.return_itd === null) {
          return b.t0_price_date.localeCompare(a.t0_price_date);
        }
        if (a.return_itd === null) return 1;
        if (b.return_itd === null) return -1;
        if (b.return_itd !== a.return_itd) return b.return_itd - a.return_itd;
        return b.t0_price_date.localeCompare(a.t0_price_date);
      });

    promptGroupDetail = {
      id: groupRow.id,
      slug: groupRow.slug,
      display_title: groupRow.display_title,
      canonical_prompt: groupRow.canonical_prompt,
      universe_label: groupRow.universe_label,
      market: normalizeMarketCode(groupRow.market),
      target_stock_count: groupRow.target_stock_count,
      polarity: groupRow.polarity,
      visibility: groupRow.visibility,
      peers,
    };
  }

  const allocated: AllocatedHolding[] = pHoldings.map((h) => ({
    symbol: h.symbol,
    yf_ticker: h.yf_ticker,
    weight_pct: Number(h.weight_pct),
    entry_price: Number(h.entry_price),
    units: Number(h.units),
  }));

  const analytics = computeHoldingsAnalytics(allocated, pricesMap, asOfDate);
  const analyticsMap = new Map(analytics.map((a) => [a.symbol, a]));

  const normalizedCitedSources =
    Array.isArray(p.cited_sources) && p.cited_sources.length > 0
      ? p.cited_sources
      : null;

  const sourceResolution = resolveHoldingSourcesAndReverseMap({
    holdings: pHoldings.map((h) => ({
      symbol: h.symbol,
      company_name: h.company_name,
      source_urls: Array.isArray(h.source_urls) ? h.source_urls : null,
    })),
    sources: normalizedCitedSources,
  });

  const orderedCitedSources = normalizedCitedSources
    ? sortSourcesByMatchedTickers(
        normalizedCitedSources,
        sourceResolution.matchedTickersByUrl
      )
    : null;

  const rawHoldings: PortfolioHoldingItem[] = pHoldings
    .map((h) => {
      const a = analyticsMap.get(h.symbol);
      const meta = metaByTicker.get(h.yf_ticker);
      const fundRow = fundamentalsByTicker.get(h.yf_ticker);
      const latestPrice = a?.latest_price ?? Number(h.entry_price);
      const symKey = h.symbol.trim().toUpperCase();
      const fundamentals: HoldingFundamentalsData | null = fundRow
        ? {
            trailing_pe: fundRow.trailing_pe,
            forward_pe: fundRow.forward_pe,
            price_to_book: fundRow.price_to_book,
            roe: fundRow.roe,
            dividend_yield: fundRow.dividend_yield,
            revenue_growth_yoy: fundRow.revenue_growth_yoy,
            earnings_growth_yoy: fundRow.earnings_growth_yoy,
            debt_to_equity: fundRow.debt_to_equity,
            insiders_pct: fundRow.insiders_pct,
            institutions_pct: fundRow.institutions_pct,
            avg_daily_volume: fundRow.avg_daily_volume,
            market_cap: fundRow.market_cap,
            fetched_at: fundRow.fetched_at.toISOString(),
          }
        : null;
      return {
        symbol: h.symbol,
        yf_ticker: h.yf_ticker,
        company_name: h.company_name,
        weight_pct: Number(h.weight_pct),
        entry_price: Number(h.entry_price),
        latest_price: latestPrice,
        stock_return_pct: a?.stock_return_pct ?? 0,
        contribution_pct: a?.contribution_pct ?? 0,
        units: Number(h.units),
        rationale: h.rationale,
        weight_rationale: h.weight_rationale?.trim() || null,
        source_urls:
          Array.isArray(h.source_urls) && h.source_urls.length > 0
            ? h.source_urls
            : null,
        matched_sources: sourceResolution.sourcesBySymbol[symKey] ?? [],
        sector: classifySector(meta),
        industry: meta?.industry ?? null,
        market_cap_inr: meta?.market_cap_inr ?? null,
        market_cap_local: meta?.market_cap_local ?? meta?.market_cap_inr ?? null,
        market_cap_bucket: classifyMarketCap(meta, marketCapSettings, market),
        amfi_category: meta?.amfi_category ?? null,
        amfi_period: meta?.amfi_period ?? null,
        avg_daily_turnover: computeHoldingDailyTurnover(
          fundamentals?.avg_daily_volume,
          latestPrice
        ),
        fundamentals,
      };
    })
    .sort((a, b) => b.weight_pct - a.weight_pct);

  const driftedWeights = computeCurrentDriftedWeights(rawHoldings);
  const driftedWeightBySym = new Map(
    driftedWeights.map((d) => [d.symbol, d.current_weight_pct])
  );
  const holdings: PortfolioHoldingItem[] = rawHoldings.map((h) => ({
    ...h,
    current_weight_pct: driftedWeightBySym.get(h.symbol) ?? h.weight_pct,
  }));

  const composition = buildPortfolioComposition(
    holdings,
    marketCapSettings,
    market
  );
  const portfolioFundamentals = computePortfolioFundamentals(holdings, market);

  return {
    portfolio: {
      id: p.id,
      slug: p.slug,
      title: p.title,
      prompt_text: p.prompt_text,
      prompt_group_id: p.prompt_group_id ?? null,
      market,
      currency:
        (p.currency?.toUpperCase() === 'USD' ? 'USD' : marketCfg.currency) as MarketCurrency,
      benchmark_name: marketCfg.benchmarkName,
      model_id: p.model_id,
      display_model_name: formatDisplayModelName(p.model_id),
      model_provider: p.model_provider,
      web_search_enabled: p.web_search_enabled,
      generation_mode: p.generation_mode,
      benchmark_symbol: p.benchmark_symbol,
      created_at: p.created_at.toISOString(),
      t0_price_date: t0Date,
      initial_capital: Number(p.initial_capital),
      is_demo_seed: p.is_demo_seed,
      is_hidden: p.is_hidden,
      owner_user_id: p.owner_user_id ?? null,
      author_display_name: groupRow?.author_display_name ?? null,
      publish_status: groupRow?.publish_status ?? null,
      rejected_symbols: p.rejected_symbols_json ?? [],
      methodology_notes:
        Array.isArray(p.methodology_notes) && p.methodology_notes.length > 0
          ? p.methodology_notes
          : null,
      reasoning_trace: p.reasoning_trace?.trim() || null,
      reasoning_type: p.reasoning_trace?.trim()
        ? (p.reasoning_type ?? null)
        : null,
      cited_sources: orderedCitedSources,
      search_queries:
        Array.isArray(p.search_queries) && p.search_queries.length > 0
          ? p.search_queries
          : null,
      excluded_candidates:
        Array.isArray(p.excluded_candidates) && p.excluded_candidates.length > 0
          ? p.excluded_candidates
          : null,
      limitations:
        Array.isArray(p.limitations) && p.limitations.length > 0
          ? p.limitations
          : null,
    },
    source_matched_tickers: sourceResolution.matchedTickersByUrl,
    is_hidden_view: !isVisiblePublicly,
    is_owner: isOwner,
    metrics,
    alpha_metrics: alphaMetrics,
    prompt_group: promptGroupDetail,
    composition,
    portfolio_fundamentals: portfolioFundamentals,
    classification_settings: marketCapSettings,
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
