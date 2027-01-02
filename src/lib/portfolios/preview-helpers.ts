import type {
  CitedSourceItem,
  ExcludedCandidateItem,
  ReasoningType,
  RejectedSymbolAudit,
} from '@/db/schema';
import {
  INITIAL_CAPITAL,
  allocateUnitsAtT0,
  normalizeWeightsProRata,
  roundTo,
  validateWeights,
  type WeightValidationResult,
} from '@/lib/analytics/nav';
import type { PriceBar } from '@/lib/market-data/yahoo';
import type { UniverseCheckResult } from '@/lib/market/index-constituents';
import {
  getMarketConfig,
  type MarketCode,
  type MarketCurrency,
} from '@/lib/markets/registry';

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
  weight_rationale?: string | null;
  source_urls?: string[] | null;
}

export interface PortfolioValidationPreview {
  title: string;
  prompt_text: string;
  model_id: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: 'api_web_search' | 'manual_import';
  market?: MarketCode;
  currency?: MarketCurrency;
  benchmark_symbol: string;
  benchmark_entry_price: number | null;
  t0_price_date: string | null;
  initial_capital: number;
  requested_count: number;
  max_weight_pct: number;
  stale_warning: string | null;
  valid_holdings: ValidatedHoldingPreview[];
  rejected_symbols: RejectedSymbolAudit[];
  weight_validation: WeightValidationResult;
  raw_valid_weight_sum: number;
  auto_normalized: boolean;
  can_lock: boolean;
  blocking_errors: string[];
  universeCheck?: UniverseCheckResult;
  fetched_bars: PriceBar[];
  methodology_notes?: string[] | null;
  reasoning_trace?: string | null;
  reasoning_type?: ReasoningType | null;
  cited_sources?: CitedSourceItem[] | null;
  search_queries?: string[] | null;
  excluded_candidates?: ExcludedCandidateItem[] | null;
  limitations?: string[] | null;
}

export interface VerifiedTickerPayload {
  symbol: string;
  yf_ticker: string;
  company_name: string;
  entry_price: number;
  price_date: string;
  rationale?: string;
}

export function computeMaxWeightPct(
  holdings: ReadonlyArray<{ weight_pct: number }>
): number {
  if (holdings.length === 0) return 0;
  return roundTo(
    holdings.reduce((max, h) => (h.weight_pct > max ? h.weight_pct : max), 0),
    4
  );
}

export function computeStaleSurvivalWarning(
  validCount: number,
  rawCandidateCount: number,
  requestedCount: number,
  market: MarketCode = 'IN'
): string | null {
  if (validCount <= 0) return null;
  const exch = getMarketConfig(market).exchangeLabel;

  if (rawCandidateCount > 0) {
    const minRaw = Math.ceil(rawCandidateCount * 0.8);
    if (validCount < minRaw) {
      const pct = Math.round((validCount / rawCandidateCount) * 100);
      return `Only ${validCount} of ${rawCandidateCount} returned stocks (${pct}%) passed active ${exch} EOD validation (< 80%). Review omitted tickers or substitute replacements before locking.`;
    }
  }

  if (requestedCount > 0) {
    const minRequested = Math.ceil(requestedCount * 0.8);
    if (validCount < minRequested) {
      const pct = Math.round((validCount / requestedCount) * 100);
      return `Only ${validCount} of ${requestedCount} requested stocks (${pct}%) are valid (< 80%). Substitute missing tickers or confirm acknowledgement before locking.`;
    }
  }

  return null;
}

function rebuildPreviewWithBaseHoldings(
  preview: PortfolioValidationPreview,
  baseHoldings: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    original_weight_pct: number;
    entry_price: number;
    price_date: string;
    rationale: string;
    weight_rationale?: string | null;
    source_urls?: string[] | null;
  }>,
  nextRejected: RejectedSymbolAudit[]
): PortfolioValidationPreview {
  const withBaseWeight = baseHoldings.map((h) => ({
    ...h,
    weight_pct: h.original_weight_pct,
  }));

  const rawValidWeightSum = roundTo(
    withBaseWeight.reduce((acc, h) => acc + h.weight_pct, 0),
    4
  );

  let workingHoldings = withBaseWeight;
  let autoNormalized = false;

  if (withBaseWeight.length > 0 && !validateWeights(withBaseWeight).valid) {
    workingHoldings = normalizeWeightsProRata(withBaseWeight);
    autoNormalized = true;
  }

  const weightValidation = validateWeights(workingHoldings);
  const capital = preview.initial_capital || INITIAL_CAPITAL;
  const allocated =
    workingHoldings.length > 0 ? allocateUnitsAtT0(workingHoldings, capital) : [];
  const unitsMap = new Map(allocated.map((a) => [a.symbol, a.units]));

  const validHoldings: ValidatedHoldingPreview[] = workingHoldings.map(
    (h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      company_name: h.company_name,
      weight_pct: h.weight_pct,
      original_weight_pct: h.original_weight_pct,
      entry_price: h.entry_price,
      price_date: h.price_date,
      units: unitsMap.get(h.symbol) ?? 0,
      rationale: h.rationale,
      ...(h.weight_rationale !== undefined
        ? { weight_rationale: h.weight_rationale }
        : {}),
      ...(h.source_urls !== undefined ? { source_urls: h.source_urls } : {}),
    })
  );

  const marketCfg = getMarketConfig(preview.market);
  const blockingErrors: string[] = [];
  if (validHoldings.length === 0) {
    blockingErrors.push(
      `Zero holdings returned valid ${marketCfg.exchangeLabel} EOD prices from Yahoo Finance.`
    );
  }
  if (!preview.benchmark_entry_price) {
    blockingErrors.push(
      `Unable to fetch latest EOD close for ${marketCfg.benchmarkName} (${preview.benchmark_symbol}).`
    );
  }
  if (!weightValidation.valid) {
    blockingErrors.push(...weightValidation.errors);
  }

  const rawCandidateCount = validHoldings.length + nextRejected.length;
  const maxWeightPct = computeMaxWeightPct(validHoldings);
  const staleWarning = computeStaleSurvivalWarning(
    validHoldings.length,
    rawCandidateCount,
    preview.requested_count,
    marketCfg.code
  );

  const validSymbolSet = new Set(
    validHoldings.map((h) => h.symbol.trim().toUpperCase())
  );
  let nextUniverseCheck = preview.universeCheck;
  if (
    nextUniverseCheck &&
    (nextUniverseCheck.status === 'failed' ||
      nextUniverseCheck.status === 'passed')
  ) {
    const remainingViolations = nextUniverseCheck.violations.filter((v) =>
      validSymbolSet.has(v.ticker.trim().toUpperCase())
    );
    nextUniverseCheck = {
      ...nextUniverseCheck,
      status: remainingViolations.length > 0 ? 'failed' : 'passed',
      violations: remainingViolations,
    };
    if (remainingViolations.length > 0 && nextUniverseCheck.indexLabel) {
      blockingErrors.push(
        `Cannot lock: ${remainingViolations.length} ticker(s) are not constituents of ${nextUniverseCheck.indexLabel}.`
      );
    }
  }

  return {
    ...preview,
    max_weight_pct: maxWeightPct,
    stale_warning: staleWarning,
    valid_holdings: validHoldings,
    rejected_symbols: nextRejected,
    weight_validation: weightValidation,
    raw_valid_weight_sum: rawValidWeightSum,
    auto_normalized: autoNormalized,
    can_lock: blockingErrors.length === 0,
    blocking_errors: blockingErrors,
    ...(nextUniverseCheck ? { universeCheck: nextUniverseCheck } : {}),
  };
}

export function applyManualTickerSubstitution(
  preview: PortfolioValidationPreview,
  omittedSymbol: string,
  replacement: VerifiedTickerPayload
): PortfolioValidationPreview {
  const targetClean = omittedSymbol.trim().toUpperCase();
  const replacementClean = replacement.symbol.trim().toUpperCase();

  if (
    preview.valid_holdings.some(
      (h) => h.symbol.toUpperCase() === replacementClean
    )
  ) {
    throw new Error(`${replacementClean} is already included in this portfolio.`);
  }

  const rejectedIdx = preview.rejected_symbols.findIndex(
    (r) => r.symbol.toUpperCase() === targetClean
  );
  if (rejectedIdx === -1) {
    throw new Error(`Omitted ticker ${targetClean} was not found.`);
  }

  const targetRejected = preview.rejected_symbols[rejectedIdx];
  const slotWeight =
    targetRejected.weight_pct > 0
      ? targetRejected.weight_pct
      : preview.valid_holdings.length > 0
        ? roundTo(100 / (preview.valid_holdings.length + 1), 4)
        : 100;

  const baseHoldings = [
    ...preview.valid_holdings.map((h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      company_name: h.company_name,
      original_weight_pct:
        h.original_weight_pct > 0 ? h.original_weight_pct : h.weight_pct,
      entry_price: h.entry_price,
      price_date: h.price_date,
      rationale: h.rationale,
      weight_rationale: h.weight_rationale ?? null,
      source_urls: h.source_urls ?? null,
    })),
    {
      symbol: replacementClean,
      yf_ticker: replacement.yf_ticker,
      company_name: replacement.company_name,
      original_weight_pct: slotWeight,
      entry_price: replacement.entry_price,
      price_date: replacement.price_date,
      rationale:
        replacement.rationale?.trim() ||
        `Manual substitute for ${targetRejected.symbol}.`,
      weight_rationale: null,
      source_urls: null,
    },
  ];

  const nextRejected = preview.rejected_symbols.filter(
    (_, idx) => idx !== rejectedIdx
  );

  return rebuildPreviewWithBaseHoldings(preview, baseHoldings, nextRejected);
}

export function applyAiReplacementsToPreview(
  preview: PortfolioValidationPreview,
  replacements: VerifiedTickerPayload[],
  additionalRejected: RejectedSymbolAudit[] = []
): PortfolioValidationPreview {
  const existingSet = new Set(
    preview.valid_holdings.map((h) => h.symbol.toUpperCase())
  );
  const slotCap = Math.max(1, preview.rejected_symbols.length);
  const uniqueAdditions = replacements
    .filter((r) => {
      const clean = r.symbol.trim().toUpperCase();
      if (!clean || existingSet.has(clean)) return false;
      existingSet.add(clean);
      return true;
    })
    .slice(0, slotCap);

  if (uniqueAdditions.length === 0) {
    if (
      additionalRejected.length === 0 ||
      (preview.requested_count > 0 &&
        preview.valid_holdings.length >= preview.requested_count)
    ) {
      return preview;
    }
    return rebuildPreviewWithBaseHoldings(
      preview,
      preview.valid_holdings.map((h) => ({
        symbol: h.symbol,
        yf_ticker: h.yf_ticker,
        company_name: h.company_name,
        original_weight_pct:
          h.original_weight_pct > 0 ? h.original_weight_pct : h.weight_pct,
        entry_price: h.entry_price,
        price_date: h.price_date,
        rationale: h.rationale,
        weight_rationale: h.weight_rationale ?? null,
        source_urls: h.source_urls ?? null,
      })),
      [...preview.rejected_symbols, ...additionalRejected]
    );
  }

  const filledSlotCount = Math.min(
    uniqueAdditions.length,
    preview.rejected_symbols.length
  );
  const replacedSlots = preview.rejected_symbols.slice(0, filledSlotCount);
  const remainingSlots = preview.rejected_symbols.slice(filledSlotCount);

  const replacedWeightTotal = replacedSlots.reduce(
    (sum, r) => sum + (r.weight_pct > 0 ? r.weight_pct : 0),
    0
  );
  const fallbackSlotWeight =
    preview.valid_holdings.length > 0
      ? roundTo(
          100 / (preview.valid_holdings.length + uniqueAdditions.length),
          4
        )
      : roundTo(100 / uniqueAdditions.length, 4);

  const perReplacementWeight =
    replacedWeightTotal > 0
      ? roundTo(replacedWeightTotal / uniqueAdditions.length, 4)
      : fallbackSlotWeight;

  const baseHoldings = [
    ...preview.valid_holdings.map((h) => ({
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      company_name: h.company_name,
      original_weight_pct:
        h.original_weight_pct > 0 ? h.original_weight_pct : h.weight_pct,
      entry_price: h.entry_price,
      price_date: h.price_date,
      rationale: h.rationale,
      weight_rationale: h.weight_rationale ?? null,
      source_urls: h.source_urls ?? null,
    })),
    ...uniqueAdditions.map((rep) => ({
      symbol: rep.symbol.trim().toUpperCase(),
      yf_ticker: rep.yf_ticker,
      company_name: rep.company_name,
      original_weight_pct: perReplacementWeight,
      entry_price: rep.entry_price,
      price_date: rep.price_date,
      rationale: rep.rationale?.trim() || 'AI replacement for omitted ticker.',
      weight_rationale: null,
      source_urls: null,
    })),
  ];

  const nextValidCount = baseHoldings.length;
  const includeFailedRetries =
    !(preview.requested_count > 0 && nextValidCount >= preview.requested_count);
  const nextRejected = includeFailedRetries
    ? [...remainingSlots, ...additionalRejected]
    : remainingSlots;
  return rebuildPreviewWithBaseHoldings(preview, baseHoldings, nextRejected);
}
