import { and, desc, gte, inArray, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  tickerMetadata,
  type CitedSourceItem,
  type ExcludedCandidateItem,
  type GenerationMode,
  type ReasoningType,
  type RejectedSymbolAudit,
  type RejectionReasonCode,
} from '@/db/schema';
import {
  allocateUnitsAtT0,
  normalizeWeightsProRata,
  roundTo,
  validateWeights,
} from '@/lib/analytics/nav';
import { detectRequestedStockCount } from '@/lib/llm/router';
import {
  EOD_FRESHNESS_LOOKBACK_DAYS,
  EOD_STALE_GAP_DAYS,
  REJECTION_REASONS,
  addCalendarDays,
  calendarDaysBetween,
  formatDateInTimezone,
  getLastCompletedTradingDateIso,
  isMarketIntradayNow,
  normalizeMarketTicker,
  toYfTicker,
  verifyAndFetchLatestEod,
  type PriceBar,
  type TickerVerificationFailure,
  type VerifiedTickerEod,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';
import {
  resolveUniverseIndexKey,
  validateHoldingsUniverse,
} from '@/lib/market/index-constituents';
import {
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';
import {
  computeMaxWeightPct,
  computeStaleSurvivalWarning,
  type PortfolioValidationPreview,
  type ValidatedHoldingPreview,
} from '@/lib/portfolios/preview-helpers';

export type { PortfolioValidationPreview, ValidatedHoldingPreview };

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CandidateHoldingInput {
  symbol: string;
  weight_pct: number;
  rationale: string;
  weight_rationale?: string | null;
  source_urls?: string[] | null;
}

export type SingleTickerVerifyResult =
  | {
      ok: true;
      symbol: string;
      yf_ticker: string;
      company_name: string;
      entry_price: number;
      price_date: string;
      bars: PriceBar[];
    }
  | {
      ok: false;
      symbol: string;
      yf_ticker: string;
      reason_code: RejectionReasonCode;
      reason: string;
    };

export async function upsertTickerCache(
  db: AnyPgDb,
  symbols: Array<{ symbol: string; yf_ticker: string; company_name: string }>,
  bars: PriceBar[],
  market: MarketCode = 'IN'
): Promise<void> {
  if (symbols.length > 0) {
    if (market === 'IN') {
      await db
        .insert(nseSymbols)
        .values(
          symbols.map((s) => ({
            symbol: s.symbol,
            yf_ticker: s.yf_ticker,
            company_name: s.company_name,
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
      const cfg = getMarketConfig(market);
      await db
        .insert(tickerMetadata)
        .values(
          symbols.map((s) => ({
            symbol: s.yf_ticker,
            company_name: s.company_name,
            market: cfg.code,
            currency: cfg.currency,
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

  for (let i = 0; i < bars.length; i += 1000) {
    const chunk = bars.slice(i, i + 1000);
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
}

export async function verifySingleTicker(
  db: AnyPgDb,
  input: { symbol: string; benchmark_date?: string; market?: MarketCode },
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    retryDelayMs?: number;
    now?: Date;
  }
): Promise<SingleTickerVerifyResult> {
  const market = normalizeMarketCode(input.market);
  const marketCfg = getMarketConfig(market);
  const sym = normalizeMarketTicker(input.symbol, market);
  const yfTicker = sym ? toYfTicker(sym, market) : input.symbol.trim().toUpperCase();

  if (!sym || !/^[A-Z0-9&-]{1,24}$/.test(sym) || sym.startsWith('^')) {
    return {
      ok: false,
      symbol: sym || input.symbol.trim().toUpperCase(),
      yf_ticker: yfTicker,
      reason_code: 'INVALID_FORMAT',
      reason:
        market === 'US'
          ? 'Invalid US ticker symbol format.'
          : REJECTION_REASONS.INVALID_FORMAT,
    };
  }

  const benchmarkTicker = marketCfg.benchmarkSymbol;
  const tickers = input.benchmark_date
    ? [yfTicker]
    : [yfTicker, benchmarkTicker];

  const { verified, failures } = await verifyAndFetchLatestEod(tickers, {
    client: options?.yahooClient,
    todayIso: options?.todayIso,
    batchDelayMs: 0,
    retryDelayMs: options?.retryDelayMs,
    now: options?.now,
    market,
    benchmarkTicker,
    benchmarkTradeDate: input.benchmark_date,
  });

  const eod = verified.get(yfTicker);
  if (!eod || !Number.isFinite(eod.adjClose) || eod.adjClose <= 0) {
    const failure = failures.get(yfTicker);
    return {
      ok: false,
      symbol: sym,
      yf_ticker: yfTicker,
      reason_code: failure?.reasonCode ?? 'NOT_FOUND',
      reason:
        failure?.reason ??
        (market === 'US'
          ? 'Ticker not found on Yahoo Finance (NYSE/NASDAQ).'
          : REJECTION_REASONS.NOT_FOUND),
    };
  }

  let cachedName: string | undefined;
  if (market === 'IN') {
    const cachedRows = await db
      .select()
      .from(nseSymbols)
      .where(inArray(nseSymbols.symbol, [sym]));
    cachedName = cachedRows[0]?.company_name;
  } else {
    const cachedRows = await db
      .select({ company_name: tickerMetadata.company_name })
      .from(tickerMetadata)
      .where(inArray(tickerMetadata.symbol, [yfTicker]));
    cachedName = cachedRows[0]?.company_name ?? undefined;
  }
  const companyName = cachedName ?? eod.companyName;

  const benchmarkBars = verified.get(benchmarkTicker)?.bars ?? [];
  await upsertTickerCache(
    db,
    [{ symbol: sym, yf_ticker: yfTicker, company_name: companyName }],
    [...eod.bars, ...benchmarkBars],
    market
  );

  return {
    ok: true,
    symbol: sym,
    yf_ticker: yfTicker,
    company_name: companyName,
    entry_price: eod.adjClose,
    price_date: eod.tradeDate,
    bars: eod.bars,
  };
}

export interface ReplacementVerifyResult {
  verified_holdings: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    weight_pct: number;
    entry_price: number;
    price_date: string;
    rationale: string;
  }>;
  rejected_symbols: RejectedSymbolAudit[];
}

export async function verifyReplacementCandidates(
  db: AnyPgDb,
  input: {
    candidates: CandidateHoldingInput[];
    excludeSymbols: string[];
    benchmarkDate?: string;
    market?: MarketCode;
  },
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    retryDelayMs?: number;
    now?: Date;
  }
): Promise<ReplacementVerifyResult> {
  const market = normalizeMarketCode(input.market);
  const marketCfg = getMarketConfig(market);
  const excludedSet = new Set(
    input.excludeSymbols.map((s) => normalizeMarketTicker(s, market)).filter(Boolean)
  );
  const deduped: Array<{
    symbol: string;
    yf_ticker: string;
    weight_pct: number;
    rationale: string;
  }> = [];
  const rejectedSymbols: RejectedSymbolAudit[] = [];

  for (const h of input.candidates) {
    const sym = normalizeMarketTicker(h.symbol, market);
    if (!sym || !/^[A-Z0-9&-]{1,24}$/.test(sym) || sym.startsWith('^')) {
      rejectedSymbols.push({
        symbol: h.symbol,
        weight_pct: h.weight_pct,
        reason_code: 'INVALID_FORMAT',
        reason:
          market === 'US'
            ? 'Invalid US ticker symbol format.'
            : REJECTION_REASONS.INVALID_FORMAT,
      });
      continue;
    }
    if (excludedSet.has(sym)) {
      rejectedSymbols.push({
        symbol: sym,
        weight_pct: h.weight_pct,
        reason_code: 'DUPLICATE',
        reason: REJECTION_REASONS.DUPLICATE,
      });
      continue;
    }
    excludedSet.add(sym);
    deduped.push({
      symbol: sym,
      yf_ticker: toYfTicker(sym, market),
      weight_pct: h.weight_pct,
      rationale: h.rationale.trim() || 'AI replacement selection',
    });
  }

  if (deduped.length === 0) {
    return { verified_holdings: [], rejected_symbols: rejectedSymbols };
  }

  const benchmarkTicker = marketCfg.benchmarkSymbol;
  const cachedNames = new Map<string, string>();
  if (market === 'IN') {
    const cachedRows = await db
      .select()
      .from(nseSymbols)
      .where(
        inArray(
          nseSymbols.symbol,
          deduped.map((c) => c.symbol)
        )
      );
    for (const r of cachedRows) cachedNames.set(r.symbol, r.company_name);
  } else {
    const cachedRows = await db
      .select({
        symbol: tickerMetadata.symbol,
        company_name: tickerMetadata.company_name,
      })
      .from(tickerMetadata)
      .where(
        inArray(
          tickerMetadata.symbol,
          deduped.map((c) => c.yf_ticker)
        )
      );
    for (const r of cachedRows) {
      if (r.company_name) cachedNames.set(r.symbol, r.company_name);
    }
  }

  const tickers = input.benchmarkDate
    ? deduped.map((c) => c.yf_ticker)
    : [...deduped.map((c) => c.yf_ticker), benchmarkTicker];

  const { verified, failures } = await verifyAndFetchLatestEod(tickers, {
    client: options?.yahooClient,
    todayIso: options?.todayIso,
    batchDelayMs: 0,
    retryDelayMs: options?.retryDelayMs,
    now: options?.now,
    market,
    benchmarkTicker,
    benchmarkTradeDate: input.benchmarkDate,
  });

  const benchmarkEod = verified.get(benchmarkTicker);
  const symbolsToCache: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
  }> = [];
  const barsToCache: PriceBar[] = benchmarkEod ? [...benchmarkEod.bars] : [];
  const verifiedHoldings: ReplacementVerifyResult['verified_holdings'] = [];

  for (const c of deduped) {
    const eod = verified.get(c.yf_ticker);
    if (!eod || !Number.isFinite(eod.adjClose) || eod.adjClose <= 0) {
      const failure = failures.get(c.yf_ticker);
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason_code: failure?.reasonCode ?? 'NOT_FOUND',
        reason: failure?.reason ?? REJECTION_REASONS.NOT_FOUND,
      });
      continue;
    }

    const companyName = cachedNames.get(c.symbol) ?? eod.companyName;
    symbolsToCache.push({
      symbol: c.symbol,
      yf_ticker: c.yf_ticker,
      company_name: companyName,
    });
    barsToCache.push(...eod.bars);
    verifiedHoldings.push({
      symbol: c.symbol,
      yf_ticker: c.yf_ticker,
      company_name: companyName,
      weight_pct: c.weight_pct,
      entry_price: eod.adjClose,
      price_date: eod.tradeDate,
      rationale: c.rationale,
    });
  }

  await upsertTickerCache(db, symbolsToCache, barsToCache, market);
  return {
    verified_holdings: verifiedHoldings,
    rejected_symbols: rejectedSymbols,
  };
}

export async function validatePortfolioCandidate(
  db: AnyPgDb,
  input: {
    title: string;
    prompt_text: string;
    model_id: string;
    model_provider: string;
    web_search_enabled: boolean;
    generation_mode: GenerationMode;
    market?: MarketCode;
    universe_label?: string | null;
    benchmark_index?: string | null;
    holdings: CandidateHoldingInput[];
    methodology_notes?: string[] | null;
    reasoning_trace?: string | null;
    reasoning_type?: ReasoningType | null;
    cited_sources?: CitedSourceItem[] | null;
    search_queries?: string[] | null;
    excluded_candidates?: ExcludedCandidateItem[] | null;
    limitations?: string[] | null;
  },
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
    skipDbCache?: boolean;
    signal?: AbortSignal;
    now?: Date;
    onProgress?: (info: {
      total: number;
      cachedCount: number;
      message: string;
    }) => void;
  }
): Promise<PortfolioValidationPreview> {
  const market = normalizeMarketCode(input.market);
  const marketCfg = getMarketConfig(market);
  const benchmarkTicker = marketCfg.benchmarkSymbol;
  const initialCapital = marketCfg.initialCapital;
  const rawCandidateCount = input.holdings.length;
  const requestedCount =
    detectRequestedStockCount(input.prompt_text) ?? rawCandidateCount;

  const rejectedSymbols: RejectedSymbolAudit[] = [];
  const dedupedCandidates: Array<{
    symbol: string;
    yf_ticker: string;
    weight_pct: number;
    rationale: string;
    weight_rationale?: string | null;
    source_urls?: string[] | null;
  }> = [];
  const seenSymbols = new Set<string>();

  for (const h of input.holdings) {
    const sym = normalizeMarketTicker(h.symbol, market);
    if (!sym || !/^[A-Z0-9&-]{1,24}$/.test(sym) || sym.startsWith('^')) {
      rejectedSymbols.push({
        symbol: h.symbol,
        weight_pct: h.weight_pct,
        reason_code: 'INVALID_FORMAT',
        reason:
          market === 'US'
            ? 'Invalid US ticker symbol format.'
            : REJECTION_REASONS.INVALID_FORMAT,
      });
      continue;
    }
    if (seenSymbols.has(sym)) {
      rejectedSymbols.push({
        symbol: sym,
        weight_pct: h.weight_pct,
        reason_code: 'DUPLICATE',
        reason: REJECTION_REASONS.DUPLICATE,
      });
      continue;
    }
    seenSymbols.add(sym);
    dedupedCandidates.push({
      symbol: sym,
      yf_ticker: toYfTicker(sym, market),
      weight_pct: h.weight_pct,
      rationale: h.rationale.trim() || 'Model selection',
      ...(h.weight_rationale !== undefined
        ? { weight_rationale: h.weight_rationale }
        : {}),
      ...(h.source_urls !== undefined ? { source_urls: h.source_urls } : {}),
    });
  }

  const now = options?.now ?? new Date();
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketCfg.timezone);
  const expectedTradingDate = getLastCompletedTradingDateIso(
    todayIso,
    now,
    market
  );
  const skipTodayIntraday =
    todayIso === formatDateInTimezone(now, marketCfg.timezone) &&
    isMarketIntradayNow(market, now);

  // Optional cache lookup: nse_symbols for IN, ticker_metadata for US (never pollutes nse_symbols with US stocks)
  const candidateSymbols = dedupedCandidates.map((c) => c.symbol);
  const candidateYfTickers = dedupedCandidates.map((c) => c.yf_ticker);
  const allTickers = [...candidateYfTickers, benchmarkTicker];
  const windowStart = addCalendarDays(todayIso, -EOD_FRESHNESS_LOOKBACK_DAYS);

  const [cachedNameMap, cachedPriceRows] = await Promise.all([
    candidateSymbols.length === 0
      ? Promise.resolve(new Map<string, string>())
      : market === 'IN'
        ? db
            .select()
            .from(nseSymbols)
            .where(inArray(nseSymbols.symbol, candidateSymbols))
            .then((rows) => new Map(rows.map((r) => [r.symbol, r.company_name])))
        : db
            .select({
              symbol: tickerMetadata.symbol,
              company_name: tickerMetadata.company_name,
            })
            .from(tickerMetadata)
            .where(inArray(tickerMetadata.symbol, candidateYfTickers))
            .then((rows) => {
              const map = new Map<string, string>();
              for (const r of rows) {
                if (r.company_name) map.set(r.symbol, r.company_name);
              }
              return map;
            }),
    options?.skipDbCache
      ? Promise.resolve([])
      : db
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
              lte(dailyPrices.trade_date, todayIso)
            )
          )
          .orderBy(desc(dailyPrices.trade_date)),
  ]);

  // Build latest settled cached bar per ticker (ignoring today's incomplete intraday bar when NSE is open).
  const latestCachedByTicker = new Map<
    string,
    { tradeDate: string; adjClose: number }
  >();
  for (const row of cachedPriceRows) {
    const tradeDate = String(row.trade_date).slice(0, 10);
    const adjClose = Number(row.adj_close);
    if (!Number.isFinite(adjClose) || adjClose <= 0) continue;
    if (skipTodayIntraday && tradeDate === todayIso) continue;
    if (!latestCachedByTicker.has(row.yf_ticker)) {
      latestCachedByTicker.set(row.yf_ticker, { tradeDate, adjClose });
    }
  }

  const verified = new Map<string, VerifiedTickerEod>();
  const failures = new Map<string, TickerVerificationFailure>();

  const cachedBenchmark = latestCachedByTicker.get(benchmarkTicker);
  const benchmarkCacheFresh =
    Boolean(cachedBenchmark) &&
    cachedBenchmark!.tradeDate >= expectedTradingDate &&
    calendarDaysBetween(cachedBenchmark!.tradeDate, todayIso) <=
      EOD_STALE_GAP_DAYS;

  const tickersToFetch: string[] = [];
  let cachedHoldingCount = 0;

  if (benchmarkCacheFresh && cachedBenchmark) {
    verified.set(benchmarkTicker, {
      yfTicker: benchmarkTicker,
      symbol: normalizeMarketTicker(benchmarkTicker, market),
      companyName: marketCfg.benchmarkName,
      tradeDate: cachedBenchmark.tradeDate,
      adjClose: cachedBenchmark.adjClose,
      bars: [],
    });

    for (const c of dedupedCandidates) {
      const cachedBar = latestCachedByTicker.get(c.yf_ticker);
      if (
        cachedBar &&
        cachedBar.tradeDate === cachedBenchmark.tradeDate &&
        cachedBar.adjClose > 0
      ) {
        verified.set(c.yf_ticker, {
          yfTicker: c.yf_ticker,
          symbol: c.symbol,
          companyName: cachedNameMap.get(c.symbol) ?? c.symbol,
          tradeDate: cachedBar.tradeDate,
          adjClose: cachedBar.adjClose,
          bars: [],
        });
        cachedHoldingCount++;
      } else {
        tickersToFetch.push(c.yf_ticker);
      }
    }
  } else {
    tickersToFetch.push(...allTickers);
  }

  const totalCandidates = dedupedCandidates.length;
  options?.onProgress?.({
    total: totalCandidates,
    cachedCount: cachedHoldingCount,
    message:
      cachedHoldingCount === totalCandidates && tickersToFetch.length === 0
        ? `Verified ${cachedHoldingCount}/${totalCandidates} tickers from EOD cache...`
        : cachedHoldingCount > 0
          ? `Verifying ${cachedHoldingCount}/${totalCandidates} cached, fetching ${tickersToFetch.length} live...`
          : `Verifying 0/${totalCandidates} tickers...`,
  });

  // Verify live Yahoo Finance EOD availability only for uncached or stale tickers.
  if (tickersToFetch.length > 0) {
    const live = await verifyAndFetchLatestEod(tickersToFetch, {
      client: options?.yahooClient,
      todayIso,
      batchDelayMs: options?.batchDelayMs ?? 100,
      retryDelayMs: options?.retryDelayMs,
      signal: options?.signal,
      now,
      market,
      benchmarkTicker,
      benchmarkTradeDate: benchmarkCacheFresh
        ? cachedBenchmark?.tradeDate
        : undefined,
    });
    for (const [k, v] of live.verified.entries()) {
      verified.set(k, v);
    }
    for (const [k, v] of live.failures.entries()) {
      failures.set(k, v);
    }
  }

  const benchmarkEod = verified.get(benchmarkTicker);
  const fetchedBars: PriceBar[] = [];
  if (benchmarkEod && benchmarkEod.bars.length > 0) {
    fetchedBars.push(...benchmarkEod.bars);
  }

  const eodVerifiedHoldings: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    weight_pct: number;
    original_weight_pct: number;
    entry_price: number;
    price_date: string;
    rationale: string;
    weight_rationale?: string | null;
    source_urls?: string[] | null;
  }> = [];

  for (const c of dedupedCandidates) {
    const eod = verified.get(c.yf_ticker);
    if (!eod || !Number.isFinite(eod.adjClose) || eod.adjClose <= 0) {
      const failure = failures.get(c.yf_ticker);
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason_code: failure?.reasonCode ?? 'NOT_FOUND',
        reason: failure?.reason ?? REJECTION_REASONS.NOT_FOUND,
      });
      continue;
    }

    if (
      benchmarkEod &&
      calendarDaysBetween(eod.tradeDate, benchmarkEod.tradeDate) >
        EOD_STALE_GAP_DAYS
    ) {
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason_code: 'STALE_OR_DELISTED',
        reason: REJECTION_REASONS.STALE_OR_DELISTED,
      });
      continue;
    }

    fetchedBars.push(...eod.bars);
    eodVerifiedHoldings.push({
      symbol: c.symbol,
      yf_ticker: c.yf_ticker,
      company_name: cachedNameMap.get(c.symbol) ?? eod.companyName,
      weight_pct: c.weight_pct,
      original_weight_pct: c.weight_pct,
      entry_price: eod.adjClose,
      price_date: eod.tradeDate,
      rationale: c.rationale,
      ...(c.weight_rationale !== undefined
        ? { weight_rationale: c.weight_rationale }
        : {}),
      ...(c.source_urls !== undefined ? { source_urls: c.source_urls } : {}),
    });
  }

  const rawValidWeightSum = roundTo(
    eodVerifiedHoldings.reduce((acc, h) => acc + h.weight_pct, 0),
    4
  );

  let workingHoldings = eodVerifiedHoldings;
  let autoNormalized = false;

  // Automatically pro-rata normalize valid weights to 100.00% if any tickers failed or sum drifts
  if (
    eodVerifiedHoldings.length > 0 &&
    !validateWeights(eodVerifiedHoldings).valid
  ) {
    workingHoldings = normalizeWeightsProRata(eodVerifiedHoldings);
    autoNormalized = true;
  }

  const weightValidation = validateWeights(workingHoldings);
  const allocated =
    workingHoldings.length > 0
      ? allocateUnitsAtT0(workingHoldings, initialCapital)
      : [];

  const unitsBySymbol = new Map(allocated.map((a) => [a.symbol, a.units]));
  const validHoldings: ValidatedHoldingPreview[] = workingHoldings.map(
    (h) => ({
      ...h,
      units: unitsBySymbol.get(h.symbol) ?? 0,
    })
  );

  const blockingErrors: string[] = [];
  if (validHoldings.length === 0) {
    blockingErrors.push(
      `Zero holdings returned valid ${marketCfg.exchangeLabel} EOD prices from Yahoo Finance.`
    );
  }
  if (!benchmarkEod) {
    blockingErrors.push(
      `Unable to fetch latest EOD close for ${marketCfg.benchmarkName} (${benchmarkTicker}).`
    );
  }
  if (!weightValidation.valid) {
    blockingErrors.push(...weightValidation.errors);
  }

  const t0PriceDate =
    benchmarkEod?.tradeDate ??
    (validHoldings.length > 0
      ? validHoldings
          .map((h) => h.price_date)
          .sort()
          .slice(-1)[0]
      : null);

  const maxWeightPct = computeMaxWeightPct(validHoldings);
  const staleWarning = computeStaleSurvivalWarning(
    validHoldings.length,
    rawCandidateCount,
    requestedCount,
    market
  );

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
    benchmark_entry_price: benchmarkEod?.adjClose ?? null,
    t0_price_date: t0PriceDate,
    initial_capital: initialCapital,
    requested_count: requestedCount,
    max_weight_pct: maxWeightPct,
    stale_warning: staleWarning,
    valid_holdings: validHoldings,
    rejected_symbols: rejectedSymbols,
    weight_validation: weightValidation,
    raw_valid_weight_sum: rawValidWeightSum,
    auto_normalized: autoNormalized,
    can_lock: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    universeCheck,
    fetched_bars: fetchedBars,
    methodology_notes: input.methodology_notes ?? null,
    reasoning_trace: input.reasoning_trace ?? null,
    reasoning_type: input.reasoning_type ?? null,
    cited_sources: input.cited_sources ?? null,
    search_queries: input.search_queries ?? null,
    excluded_candidates: input.excluded_candidates ?? null,
    limitations: input.limitations ?? null,
  };
}
