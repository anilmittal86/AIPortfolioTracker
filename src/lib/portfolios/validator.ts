import { inArray } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  nseSymbols,
  type GenerationMode,
  type RejectedSymbolAudit,
} from '@/db/schema';
import {
  INITIAL_CAPITAL,
  allocateUnitsAtT0,
  normalizeWeightsProRata,
  roundTo,
  validateWeights,
  type WeightValidationResult,
} from '@/lib/analytics/nav';
import { NIFTY_500_BENCHMARK } from '@/lib/benchmarks';
import {
  toNseSymbol,
  toYfTicker,
  verifyAndFetchLatestEod,
  type PriceBar,
  type YahooChartClient,
} from '@/lib/market-data/yahoo';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CandidateHoldingInput {
  symbol: string;
  weight_pct: number;
  rationale: string;
}

export interface ValidatedHoldingPreview {
  symbol: string;
  yf_ticker: string;
  company_name: string;
  weight_pct: number;
  original_weight_pct: number;
  entry_price: number;
  price_date: string;
  units: number;
  rationale: string;
}

export interface PortfolioValidationPreview {
  title: string;
  prompt_text: string;
  model_id: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: GenerationMode;
  benchmark_symbol: string;
  benchmark_entry_price: number | null;
  t0_price_date: string | null;
  initial_capital: number;
  valid_holdings: ValidatedHoldingPreview[];
  rejected_symbols: RejectedSymbolAudit[];
  weight_validation: WeightValidationResult;
  raw_valid_weight_sum: number;
  auto_normalized: boolean;
  can_lock: boolean;
  blocking_errors: string[];
  fetched_bars: PriceBar[];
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
    holdings: CandidateHoldingInput[];
  },
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
  }
): Promise<PortfolioValidationPreview> {
  const benchmarkTicker = NIFTY_500_BENCHMARK.yfTicker;
  const rejectedSymbols: RejectedSymbolAudit[] = [];
  const dedupedCandidates: Array<{
    symbol: string;
    yf_ticker: string;
    weight_pct: number;
    rationale: string;
  }> = [];
  const seenSymbols = new Set<string>();

  for (const h of input.holdings) {
    const sym = toNseSymbol(h.symbol);
    if (!sym || !/^[A-Z0-9&-]{1,24}$/.test(sym) || sym.startsWith('^')) {
      rejectedSymbols.push({
        symbol: h.symbol,
        weight_pct: h.weight_pct,
        reason: 'Invalid NSE ticker symbol format',
      });
      continue;
    }
    if (seenSymbols.has(sym)) {
      rejectedSymbols.push({
        symbol: sym,
        weight_pct: h.weight_pct,
        reason: 'Duplicate symbol in portfolio payload',
      });
      continue;
    }
    seenSymbols.add(sym);
    dedupedCandidates.push({
      symbol: sym,
      yf_ticker: toYfTicker(sym),
      weight_pct: h.weight_pct,
      rationale: h.rationale.trim() || 'Model selection',
    });
  }

  // Optional cache lookup in nse_symbols for clean company names (never blocks valid .NS tickers)
  const candidateSymbols = dedupedCandidates.map((c) => c.symbol);
  const cachedRows =
    candidateSymbols.length > 0
      ? await db
          .select()
          .from(nseSymbols)
          .where(inArray(nseSymbols.symbol, candidateSymbols))
      : [];
  const cachedNameMap = new Map(
    cachedRows.map((r) => [r.symbol, r.company_name])
  );

  // Verify live Yahoo Finance EOD availability for all .NS equities + ^CRSLDX
  const tickersToVerify = [
    ...dedupedCandidates.map((c) => c.yf_ticker),
    benchmarkTicker,
  ];

  const { verified } = await verifyAndFetchLatestEod(tickersToVerify, {
    client: options?.yahooClient,
    todayIso: options?.todayIso,
    batchDelayMs: options?.batchDelayMs ?? 100,
    retryDelayMs: options?.retryDelayMs,
  });

  const benchmarkEod = verified.get(benchmarkTicker);
  const fetchedBars: PriceBar[] = [];
  if (benchmarkEod) {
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
  }> = [];

  for (const c of dedupedCandidates) {
    const eod = verified.get(c.yf_ticker);
    if (!eod || !Number.isFinite(eod.adjClose) || eod.adjClose <= 0) {
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason: `No valid Yahoo Finance EOD adjclose for ${c.yf_ticker}`,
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
      ? allocateUnitsAtT0(workingHoldings, INITIAL_CAPITAL)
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
      'Zero holdings returned valid .NS EOD prices from Yahoo Finance.'
    );
  }
  if (!benchmarkEod) {
    blockingErrors.push(
      `Unable to fetch latest EOD close for Nifty 500 (${benchmarkTicker}).`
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

  return {
    title: input.title.trim(),
    prompt_text: input.prompt_text.trim(),
    model_id: input.model_id.trim(),
    model_provider: input.model_provider.trim(),
    web_search_enabled: input.web_search_enabled,
    generation_mode: input.generation_mode,
    benchmark_symbol: benchmarkTicker,
    benchmark_entry_price: benchmarkEod?.adjClose ?? null,
    t0_price_date: t0PriceDate,
    initial_capital: INITIAL_CAPITAL,
    valid_holdings: validHoldings,
    rejected_symbols: rejectedSymbols,
    weight_validation: weightValidation,
    raw_valid_weight_sum: rawValidWeightSum,
    auto_normalized: autoNormalized,
    can_lock: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    fetched_bars: fetchedBars,
  };
}
