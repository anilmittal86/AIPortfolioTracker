import { inArray } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  nseSymbols,
  type GenerationMode,
  type OutOfUniverseSymbolAudit,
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
import { resolveBenchmarkByUniverse } from '@/lib/benchmarks';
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
  sector: string;
  index_membership: string[];
  in_target_universe: boolean;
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
  target_universe: string;
  benchmark_symbol: string;
  t0_price_date: string | null;
  initial_capital: number;
  reconcile_mode: 'strict' | 'normalize';
  valid_holdings: ValidatedHoldingPreview[];
  rejected_symbols: RejectedSymbolAudit[];
  out_of_universe_symbols: OutOfUniverseSymbolAudit[];
  weight_validation: WeightValidationResult;
  raw_valid_weight_sum: number;
  requires_reconciliation: boolean;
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
    target_universe: string;
    benchmark_symbol?: string;
    holdings: CandidateHoldingInput[];
    reconcile_mode?: 'strict' | 'normalize';
  },
  options?: {
    yahooClient?: YahooChartClient;
    todayIso?: string;
    batchDelayMs?: number;
    retryDelayMs?: number;
  }
): Promise<PortfolioValidationPreview> {
  const reconcileMode = input.reconcile_mode ?? 'strict';
  const normalizedTarget = input.target_universe.trim().toUpperCase();
  const defaultBench = resolveBenchmarkByUniverse(normalizedTarget);
  const requestedBenchmark =
    input.benchmark_symbol?.trim() || defaultBench.yfTicker;

  const rejectedSymbols: RejectedSymbolAudit[] = [];
  const outOfUniverseSymbols: OutOfUniverseSymbolAudit[] = [];
  const dedupedCandidates: Array<{
    symbol: string;
    weight_pct: number;
    rationale: string;
  }> = [];
  const seenSymbols = new Set<string>();

  for (const h of input.holdings) {
    const sym = toNseSymbol(h.symbol);
    if (!sym || !/^[A-Z0-9&-]{1,24}$/.test(sym)) {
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
      weight_pct: h.weight_pct,
      rationale: h.rationale.trim() || 'Model selection',
    });
  }

  const candidateSymbols = dedupedCandidates.map((c) => c.symbol);
  const dbSymbols =
    candidateSymbols.length > 0
      ? await db
          .select()
          .from(nseSymbols)
          .where(inArray(nseSymbols.symbol, candidateSymbols))
      : [];

  const nseMap = new Map(dbSymbols.map((r) => [r.symbol, r]));
  const masterMatched: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    sector: string;
    index_membership: string[];
    weight_pct: number;
    rationale: string;
  }> = [];

  for (const c of dedupedCandidates) {
    const row = nseMap.get(c.symbol);
    if (!row || !row.is_active) {
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason: 'Not found in active NSE symbol master (nse_symbols)',
      });
      continue;
    }
    const indices = (row.index_membership ?? []).map((x) => x.toUpperCase());
    if (indices.includes('BENCHMARK')) {
      rejectedSymbols.push({
        symbol: c.symbol,
        weight_pct: c.weight_pct,
        reason: 'Benchmark index proxy cannot be held as an equity constituent',
      });
      continue;
    }

    masterMatched.push({
      symbol: row.symbol,
      yf_ticker: row.yf_ticker || toYfTicker(row.symbol),
      company_name: row.company_name,
      sector: row.sector,
      index_membership: indices,
      weight_pct: c.weight_pct,
      rationale: c.rationale,
    });
  }

  // Verify live Yahoo Finance EOD availability for matched equities + benchmark
  const tickersToVerify = [
    ...masterMatched.map((m) => m.yf_ticker),
    requestedBenchmark,
  ];
  if (
    defaultBench.fallbackYfTicker &&
    requestedBenchmark === defaultBench.yfTicker
  ) {
    tickersToVerify.push(defaultBench.fallbackYfTicker);
  }

  const { verified } = await verifyAndFetchLatestEod(tickersToVerify, {
    client: options?.yahooClient,
    todayIso: options?.todayIso,
    batchDelayMs: options?.batchDelayMs ?? 100,
    retryDelayMs: options?.retryDelayMs,
  });

  let activeBenchmarkTicker = requestedBenchmark;
  let benchmarkEod = verified.get(requestedBenchmark);
  if (!benchmarkEod && defaultBench.fallbackYfTicker) {
    const fb = verified.get(defaultBench.fallbackYfTicker);
    if (fb) {
      activeBenchmarkTicker = defaultBench.fallbackYfTicker;
      benchmarkEod = fb;
    }
  }

  const eodVerifiedHoldings: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    sector: string;
    index_membership: string[];
    in_target_universe: boolean;
    weight_pct: number;
    original_weight_pct: number;
    entry_price: number;
    price_date: string;
    rationale: string;
  }> = [];
  const fetchedBars: PriceBar[] = [];

  if (benchmarkEod) {
    fetchedBars.push(...benchmarkEod.bars);
  }

  for (const m of masterMatched) {
    const eod = verified.get(m.yf_ticker);
    if (!eod || !Number.isFinite(eod.adjClose) || eod.adjClose <= 0) {
      rejectedSymbols.push({
        symbol: m.symbol,
        weight_pct: m.weight_pct,
        reason: `No valid Yahoo Finance EOD adjclose for ${m.yf_ticker}`,
      });
      continue;
    }

    fetchedBars.push(...eod.bars);
    const inUniverse =
      normalizedTarget === 'ALL' ||
      m.index_membership.includes(normalizedTarget);

    if (!inUniverse) {
      outOfUniverseSymbols.push({
        symbol: m.symbol,
        yf_ticker: m.yf_ticker,
        weight_pct: m.weight_pct,
        actual_indices: m.index_membership,
        target_universe: normalizedTarget,
      });
    }

    eodVerifiedHoldings.push({
      ...m,
      in_target_universe: inUniverse,
      original_weight_pct: m.weight_pct,
      entry_price: eod.adjClose,
      price_date: eod.tradeDate,
    });
  }

  const rawValidWeightSum = roundTo(
    eodVerifiedHoldings.reduce((acc, h) => acc + h.weight_pct, 0),
    4
  );

  let workingHoldings = eodVerifiedHoldings;
  if (reconcileMode === 'normalize' && eodVerifiedHoldings.length > 0) {
    workingHoldings = normalizeWeightsProRata(eodVerifiedHoldings);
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
      'Zero holdings passed NSE symbol master and live Yahoo Finance verification.'
    );
  }
  if (!benchmarkEod) {
    blockingErrors.push(
      `Unable to fetch latest EOD close for benchmark ${requestedBenchmark}.`
    );
  }
  if (!weightValidation.valid) {
    blockingErrors.push(...weightValidation.errors);
  }

  const requiresReconciliation =
    validHoldings.length > 0 &&
    !validateWeights(eodVerifiedHoldings).valid &&
    reconcileMode !== 'normalize';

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
    target_universe: normalizedTarget,
    benchmark_symbol: activeBenchmarkTicker,
    t0_price_date: t0PriceDate,
    initial_capital: INITIAL_CAPITAL,
    reconcile_mode: reconcileMode,
    valid_holdings: validHoldings,
    rejected_symbols: rejectedSymbols,
    out_of_universe_symbols: outOfUniverseSymbols,
    weight_validation: weightValidation,
    raw_valid_weight_sum: rawValidWeightSum,
    requires_reconciliation: requiresReconciliation,
    can_lock: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    fetched_bars: fetchedBars,
  };
}
