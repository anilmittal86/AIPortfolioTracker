import type { MarketCode } from '@/lib/markets/registry';

export interface HoldingFundamentalsData {
  trailing_pe: number | null;
  forward_pe: number | null;
  price_to_book: number | null;
  roe: number | null;
  dividend_yield: number | null;
  revenue_growth_yoy: number | null;
  earnings_growth_yoy: number | null;
  debt_to_equity: number | null;
  insiders_pct: number | null;
  institutions_pct: number | null;
  avg_daily_volume: number | null;
  market_cap: number | null;
  fetched_at: string | null;
}

export interface HoldingForFundamentals {
  weight_pct: number;
  current_weight_pct?: number | null;
  entry_price?: number | null;
  latest_price?: number | null;
  sector?: string | null;
  avg_daily_turnover?: number | null;
  fundamentals?: HoldingFundamentalsData | null;
}

export interface MetricCoverage {
  covered: number;
  total: number;
}

export interface PortfolioFundamentalsSummary {
  weighted_pe: number | null;
  pe_coverage: MetricCoverage;
  weighted_pb: number | null;
  pb_coverage: MetricCoverage;
  weighted_roe: number | null;
  median_roe: number | null;
  implied_roe: number | null;
  roe_coverage: MetricCoverage;
  weighted_dividend_yield: number | null;
  dividend_yield_coverage: MetricCoverage;
  median_revenue_growth_yoy: number | null;
  revenue_growth_coverage: MetricCoverage;
  median_earnings_growth_yoy: number | null;
  earnings_growth_coverage: MetricCoverage;
  profit_neg_count: number;
  profit_total_count: number;
  sales_neg_count: number;
  sales_total_count: number;
  median_debt_to_equity_ex_fin: number | null;
  de_coverage: MetricCoverage;
  financial_excluded_count: number;
  weighted_insiders_pct: number | null;
  weighted_institutions_pct: number | null;
  weighted_public_pct: number | null;
  ownership_coverage: MetricCoverage;
  median_daily_turnover: number | null;
  liquidity_coverage: MetricCoverage;
  low_liquidity_count: number;
  low_liquidity_threshold: number;
  flagged_holdings_count: number;
  covered_holdings_count: number;
  total_holdings: number;
  as_of: string | null;
}

export function getLowLiquidityThreshold(market: MarketCode): number {
  return market === 'US' ? 2_000_000 : 50_000_000;
}

export function isFinancialServicesSector(
  sector: string | null | undefined
): boolean {
  return (sector ?? '').trim().toLowerCase() === 'financial services';
}

/**
 * Rejects obvious dual-class / currency unit corruptions in Yahoo `priceToBook`
 * (e.g., Class A book value divided into Class B price on `BRK-B` producing ~0.0012x)
 * while preserving legitimate deep-value ratios.
 */
export function sanitizePriceToBook(
  pb: number | null | undefined,
  pe?: number | null,
  roe?: number | null
): number | null {
  if (pb == null || !Number.isFinite(pb) || pb <= 0) {
    return null;
  }
  if (pb < 0.05) {
    return null;
  }
  if (
    pb < 0.15 &&
    pe != null &&
    Number.isFinite(pe) &&
    pe > 0 &&
    roe != null &&
    Number.isFinite(roe) &&
    roe > 0 &&
    (pe * roe) / pb > 10
  ) {
    return null;
  }
  return pb;
}

export function computeHoldingDailyTurnover(
  avgDailyVolume: number | null | undefined,
  latestClose: number | null | undefined
): number | null {
  if (
    typeof avgDailyVolume !== 'number' ||
    !Number.isFinite(avgDailyVolume) ||
    avgDailyVolume <= 0 ||
    typeof latestClose !== 'number' ||
    !Number.isFinite(latestClose) ||
    latestClose <= 0
  ) {
    return null;
  }
  return avgDailyVolume * latestClose;
}

export function hasAnyFundamentalFlag(
  h: HoldingForFundamentals,
  market: MarketCode
): boolean {
  const f = h.fundamentals;
  const threshold = getLowLiquidityThreshold(market);
  const turnover =
    h.avg_daily_turnover ??
    computeHoldingDailyTurnover(f?.avg_daily_volume, h.latest_price);
  if (turnover !== null && Number.isFinite(turnover) && turnover < threshold) {
    return true;
  }
  if (!f) return false;
  if (
    f.earnings_growth_yoy !== null &&
    Number.isFinite(f.earnings_growth_yoy) &&
    f.earnings_growth_yoy < 0
  ) {
    return true;
  }
  if (f.roe !== null && Number.isFinite(f.roe) && f.roe < 0.12) {
    return true;
  }
  if (
    !isFinancialServicesSector(h.sector) &&
    f.debt_to_equity !== null &&
    Number.isFinite(f.debt_to_equity) &&
    f.debt_to_equity > 1.0
  ) {
    return true;
  }
  return false;
}

function getEffectiveWeight(h: HoldingForFundamentals): number {
  if (
    typeof h.current_weight_pct === 'number' &&
    Number.isFinite(h.current_weight_pct) &&
    h.current_weight_pct > 0
  ) {
    return h.current_weight_pct;
  }
  const baseWeight =
    Number.isFinite(h.weight_pct) && h.weight_pct > 0 ? h.weight_pct : 0;
  if (
    typeof h.entry_price === 'number' &&
    Number.isFinite(h.entry_price) &&
    h.entry_price > 0 &&
    typeof h.latest_price === 'number' &&
    Number.isFinite(h.latest_price) &&
    h.latest_price > 0
  ) {
    return baseWeight * (h.latest_price / h.entry_price);
  }
  return baseWeight;
}

function weightedHarmonicMean(
  entries: ReadonlyArray<{ value: number; weight: number }>
): number | null {
  let sumW = 0;
  let denom = 0;
  for (const e of entries) {
    if (
      !Number.isFinite(e.value) ||
      e.value <= 0 ||
      !Number.isFinite(e.weight) ||
      e.weight <= 0
    ) {
      continue;
    }
    sumW += e.weight;
    denom += e.weight / e.value;
  }
  if (sumW <= 0 || denom <= 0) return null;
  return sumW / denom;
}

function weightedMean(
  entries: ReadonlyArray<{ value: number; weight: number }>
): number | null {
  let sumW = 0;
  let sumWV = 0;
  for (const e of entries) {
    if (
      !Number.isFinite(e.value) ||
      !Number.isFinite(e.weight) ||
      e.weight <= 0
    ) {
      continue;
    }
    sumW += e.weight;
    sumWV += e.weight * e.value;
  }
  if (sumW <= 0) return null;
  return sumWV / sumW;
}

/**
 * Midpoint linearly interpolated weighted median:
 * sorts ascending, normalizes weights to 1, places each point at `mid[i] = cum[i] - 0.5 * w[i]`,
 * clamps at endpoints, and linearly interpolates across the straddling pair around 0.5.
 */
export function weightedMedian(
  entries: ReadonlyArray<{ value: number; weight: number }>
): number | null {
  const valid = entries
    .filter(
      (e) =>
        Number.isFinite(e.value) &&
        Number.isFinite(e.weight) &&
        e.weight > 0
    )
    .sort((a, b) => a.value - b.value);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0].value;

  const totalW = valid.reduce((sum, e) => sum + e.weight, 0);
  if (totalW <= 0) return null;

  const mids: number[] = [];
  let cum = 0;
  for (const item of valid) {
    const w = item.weight / totalW;
    cum += w;
    mids.push(cum - 0.5 * w);
  }

  if (0.5 <= mids[0]) return valid[0].value;
  const lastIdx = valid.length - 1;
  if (0.5 >= mids[lastIdx]) return valid[lastIdx].value;

  for (let i = 0; i < lastIdx; i++) {
    const m0 = mids[i];
    const m1 = mids[i + 1];
    if (m0 <= 0.5 && 0.5 <= m1) {
      const span = m1 - m0;
      if (span <= 0) return (valid[i].value + valid[i + 1].value) / 2;
      const t = (0.5 - m0) / span;
      return valid[i].value + t * (valid[i + 1].value - valid[i].value);
    }
  }

  return valid[lastIdx].value;
}

export function computePortfolioFundamentals(
  holdings: ReadonlyArray<HoldingForFundamentals>,
  market: MarketCode
): PortfolioFundamentalsSummary {
  const total = holdings.length;
  const lowLiquidityThreshold = getLowLiquidityThreshold(market);

  const rawWeights = holdings.map((h) => getEffectiveWeight(h));
  const weightSum = rawWeights.reduce((sum, w) => sum + w, 0);
  const normalizedWeights =
    weightSum > 0
      ? rawWeights.map((w) => w / weightSum)
      : holdings.map(() => (total > 0 ? 1 / total : 0));

  const peEntries: Array<{ value: number; weight: number }> = [];
  const pbEntries: Array<{ value: number; weight: number }> = [];
  const roeEntries: Array<{ value: number; weight: number }> = [];
  const divEntries: Array<{ value: number; weight: number }> = [];
  const revEntries: Array<{ value: number; weight: number }> = [];
  const earnEntries: Array<{ value: number; weight: number }> = [];
  const deEntries: Array<{ value: number; weight: number }> = [];
  const insidersEntries: Array<{ value: number; weight: number }> = [];
  const institutionsEntries: Array<{ value: number; weight: number }> = [];
  const turnoverEntries: Array<{ value: number; weight: number }> = [];

  let financialExcludedCount = 0;
  let lowLiquidityCount = 0;
  let profitNegCount = 0;
  let salesNegCount = 0;
  let flaggedHoldingsCount = 0;
  let coveredHoldingsCount = 0;
  let latestAsOfMs = 0;
  let latestAsOf: string | null = null;

  for (let i = 0; i < holdings.length; i++) {
    const h = holdings[i];
    const w = normalizedWeights[i];
    const f = h.fundamentals;
    const isFin = isFinancialServicesSector(h.sector);
    if (isFin) financialExcludedCount++;

    if (hasAnyFundamentalFlag(h, market)) {
      flaggedHoldingsCount++;
    }

    if (!f) continue;

    if (f.fetched_at) {
      coveredHoldingsCount++;
      const ms = Date.parse(f.fetched_at);
      if (Number.isFinite(ms) && ms > latestAsOfMs) {
        latestAsOfMs = ms;
        latestAsOf = f.fetched_at;
      }
    }

    if (
      f.trailing_pe !== null &&
      Number.isFinite(f.trailing_pe) &&
      f.trailing_pe > 0
    ) {
      peEntries.push({ value: f.trailing_pe, weight: w });
    }
    const sanitizedPb = sanitizePriceToBook(
      f.price_to_book,
      f.trailing_pe,
      f.roe
    );
    if (sanitizedPb !== null) {
      pbEntries.push({ value: sanitizedPb, weight: w });
    }
    if (f.roe !== null && Number.isFinite(f.roe)) {
      roeEntries.push({ value: f.roe, weight: w });
    }
    if (
      f.dividend_yield !== null &&
      Number.isFinite(f.dividend_yield) &&
      f.dividend_yield >= 0
    ) {
      divEntries.push({ value: f.dividend_yield, weight: w });
    } else if (
      f.market_cap !== null &&
      Number.isFinite(f.market_cap) &&
      f.market_cap > 0
    ) {
      divEntries.push({ value: 0, weight: w });
    }
    if (
      f.revenue_growth_yoy !== null &&
      Number.isFinite(f.revenue_growth_yoy)
    ) {
      revEntries.push({ value: f.revenue_growth_yoy, weight: w });
      if (f.revenue_growth_yoy < 0) salesNegCount++;
    }
    if (
      f.earnings_growth_yoy !== null &&
      Number.isFinite(f.earnings_growth_yoy)
    ) {
      earnEntries.push({ value: f.earnings_growth_yoy, weight: w });
      if (f.earnings_growth_yoy < 0) profitNegCount++;
    }
    if (
      !isFin &&
      f.debt_to_equity !== null &&
      Number.isFinite(f.debt_to_equity) &&
      f.debt_to_equity >= 0
    ) {
      deEntries.push({ value: f.debt_to_equity, weight: w });
    }

    const hasInsiders =
      f.insiders_pct !== null && Number.isFinite(f.insiders_pct);
    const hasInst =
      f.institutions_pct !== null && Number.isFinite(f.institutions_pct);
    if (hasInsiders || hasInst) {
      const rawIns = hasInsiders
        ? Math.min(1, Math.max(0, f.insiders_pct!))
        : 0;
      const rawInst = hasInst
        ? Math.min(1, Math.max(0, f.institutions_pct!))
        : 0;
      const sumOwn = rawIns + rawInst;
      const scale = sumOwn > 1 ? 1 / sumOwn : 1;
      insidersEntries.push({ value: rawIns * scale, weight: w });
      institutionsEntries.push({ value: rawInst * scale, weight: w });
    }

    const turnover =
      h.avg_daily_turnover ??
      computeHoldingDailyTurnover(f.avg_daily_volume, h.latest_price);
    if (turnover !== null) {
      turnoverEntries.push({ value: turnover, weight: w });
      if (turnover < lowLiquidityThreshold) {
        lowLiquidityCount++;
      }
    }
  }

  const weightedPe = weightedHarmonicMean(peEntries);
  const weightedPb = weightedHarmonicMean(pbEntries);
  const weightedInsiders = weightedMean(insidersEntries);
  const weightedInstitutions = weightedMean(institutionsEntries);
  const weightedPublic =
    weightedInsiders !== null && weightedInstitutions !== null
      ? Math.max(0, 1 - weightedInsiders - weightedInstitutions)
      : null;

  return {
    weighted_pe: weightedPe,
    pe_coverage: { covered: peEntries.length, total },
    weighted_pb: weightedPb,
    pb_coverage: { covered: pbEntries.length, total },
    weighted_roe: weightedMean(roeEntries),
    median_roe: weightedMedian(roeEntries),
    implied_roe:
      weightedPb !== null && weightedPe !== null && weightedPe > 0
        ? weightedPb / weightedPe
        : null,
    roe_coverage: { covered: roeEntries.length, total },
    weighted_dividend_yield: weightedMean(divEntries),
    dividend_yield_coverage: { covered: divEntries.length, total },
    median_revenue_growth_yoy: weightedMedian(revEntries),
    revenue_growth_coverage: { covered: revEntries.length, total },
    median_earnings_growth_yoy: weightedMedian(earnEntries),
    earnings_growth_coverage: { covered: earnEntries.length, total },
    profit_neg_count: profitNegCount,
    profit_total_count: earnEntries.length,
    sales_neg_count: salesNegCount,
    sales_total_count: revEntries.length,
    median_debt_to_equity_ex_fin: weightedMedian(deEntries),
    de_coverage: {
      covered: deEntries.length,
      total: Math.max(0, total - financialExcludedCount),
    },
    financial_excluded_count: financialExcludedCount,
    weighted_insiders_pct: weightedInsiders,
    weighted_institutions_pct: weightedInstitutions,
    weighted_public_pct: weightedPublic,
    ownership_coverage: { covered: insidersEntries.length, total },
    median_daily_turnover: weightedMedian(turnoverEntries),
    liquidity_coverage: { covered: turnoverEntries.length, total },
    low_liquidity_count: lowLiquidityCount,
    low_liquidity_threshold: lowLiquidityThreshold,
    flagged_holdings_count: flaggedHoldingsCount,
    covered_holdings_count: coveredHoldingsCount,
    total_holdings: total,
    as_of: latestAsOf,
  };
}

export function formatMultiple(
  value: number | null | undefined,
  decimals = 1
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(decimals)}x`;
}

export function formatDecimalPct(
  value: number | null | undefined,
  options?: { signed?: boolean; decimals?: number }
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const pct = value * 100;
  const decimals = options?.decimals ?? 1;
  const sign = options?.signed && pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(decimals)}%`;
}

export function formatTurnover(
  value: number | null | undefined,
  market: MarketCode,
  options?: { includePerDay?: boolean }
): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return '—';
  }
  const suffix = options?.includePerDay ? '/day' : '';
  if (market === 'US') {
    const millions = value / 1e6;
    const digits = millions >= 100 ? 0 : 1;
    return `$${millions.toFixed(digits)}M${suffix}`;
  }
  const crores = value / 1e7;
  const digits = crores >= 100 ? 0 : 1;
  return `₹${crores.toFixed(digits)} Cr${suffix}`;
}

export function formatLiquidityThresholdLabel(market: MarketCode): string {
  return market === 'US' ? '$2M/day' : '₹5 Cr/day';
}
