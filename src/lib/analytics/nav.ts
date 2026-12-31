export const INITIAL_CAPITAL = 1_000_000;
export const WEIGHT_SUM_TARGET = 100;
export const WEIGHT_SUM_TOLERANCE = 0.01;

export const HORIZON_WINDOWS = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
} as const;

export type HorizonKey = keyof typeof HORIZON_WINDOWS;

export interface WeightedSymbol {
  symbol: string;
  weight_pct: number;
}

export interface WeightValidationResult {
  valid: boolean;
  sumPct: number;
  deltaPct: number;
  errors: string[];
}

export interface HoldingAllocationInput {
  symbol: string;
  yf_ticker: string;
  weight_pct: number;
  entry_price: number;
}

export interface AllocatedHolding extends HoldingAllocationInput {
  units: number;
}

export interface NavHistoryPoint {
  trade_date: string;
  nav: number;
  benchmark_nav: number;
}

export interface CarryForwardEvent {
  yf_ticker: string;
  trade_date: string;
  carried_price: number;
}

export interface DailyNavComputationResult {
  series: NavHistoryPoint[];
  carryForwardCount: number;
  carryForwardEvents: CarryForwardEvent[];
}

export interface HorizonMetrics {
  return_1m: number | null;
  return_3m: number | null;
  return_6m: number | null;
  return_1y: number | null;
  return_itd: number | null;
  benchmark_1m: number | null;
  benchmark_3m: number | null;
  benchmark_6m: number | null;
  benchmark_1y: number | null;
  benchmark_itd: number | null;
  alpha: number | null;
  max_drawdown: number | null;
  elapsed_days: number;
  as_of_date: string | null;
}

export interface BenchmarkWindowReturns {
  return_1m: number | null;
  return_3m: number | null;
  return_6m: number | null;
  return_1y: number | null;
  as_of_date: string | null;
}

export interface HoldingAnalytics {
  symbol: string;
  yf_ticker: string;
  weight_pct: number;
  entry_price: number;
  units: number;
  latest_price: number;
  stock_return_pct: number;
  contribution_pct: number;
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function calendarDaysBetween(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const ms = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  return Math.round(ms / 86_400_000);
}

export function validateWeights(
  items: readonly WeightedSymbol[]
): WeightValidationResult {
  const errors: string[] = [];
  if (items.length === 0) {
    return {
      valid: false,
      sumPct: 0,
      deltaPct: -100,
      errors: ['Portfolio must contain at least one holding.'],
    };
  }

  const seen = new Set<string>();
  let sum = 0;

  for (const item of items) {
    const sym = item.symbol.trim().toUpperCase();
    if (!sym) {
      errors.push('Encountered holding with empty symbol.');
    } else if (seen.has(sym)) {
      errors.push(`Duplicate symbol: ${sym}`);
    } else {
      seen.add(sym);
    }

    if (!Number.isFinite(item.weight_pct) || item.weight_pct <= 0) {
      errors.push(`Weight for ${sym || 'unknown'} must be > 0%.`);
    } else {
      sum += item.weight_pct;
    }
  }

  const sumPct = roundTo(sum, 4);
  const deltaPct = roundTo(sumPct - WEIGHT_SUM_TARGET, 4);
  if (Math.abs(deltaPct) > WEIGHT_SUM_TOLERANCE) {
    errors.push(
      `Portfolio weights sum to ${sumPct.toFixed(2)}%, outside ${WEIGHT_SUM_TARGET.toFixed(2)}% ± ${WEIGHT_SUM_TOLERANCE.toFixed(2)}%.`
    );
  }

  return {
    valid: errors.length === 0,
    sumPct,
    deltaPct,
    errors,
  };
}

export function normalizeWeightsProRata<T extends WeightedSymbol>(
  items: readonly T[]
): T[] {
  if (items.length === 0) {
    throw new Error('Cannot normalize an empty holdings list.');
  }

  const positiveTotal = items.reduce(
    (acc, item) =>
      acc +
      (Number.isFinite(item.weight_pct) && item.weight_pct > 0
        ? item.weight_pct
        : 0),
    0
  );
  if (positiveTotal <= 0) {
    throw new Error(
      'Cannot normalize weights when total positive weight is 0.'
    );
  }

  const normalized = items.map((item) => ({
    ...item,
    weight_pct: roundTo((item.weight_pct / positiveTotal) * 100, 4),
  }));

  const currentSum = roundTo(
    normalized.reduce((acc, item) => acc + item.weight_pct, 0),
    4
  );
  const residue = roundTo(100 - currentSum, 4);
  if (residue !== 0) {
    let maxIdx = 0;
    for (let i = 1; i < normalized.length; i++) {
      if (normalized[i].weight_pct > normalized[maxIdx].weight_pct) {
        maxIdx = i;
      }
    }
    normalized[maxIdx] = {
      ...normalized[maxIdx],
      weight_pct: roundTo(normalized[maxIdx].weight_pct + residue, 4),
    };
  }

  return normalized;
}

export function allocateUnitsAtT0(
  holdings: readonly HoldingAllocationInput[],
  initialCapital = INITIAL_CAPITAL
): AllocatedHolding[] {
  return holdings.map((h) => {
    if (!Number.isFinite(h.entry_price) || h.entry_price <= 0) {
      throw new Error(
        `Invalid T0 entry_price for ${h.symbol}: ${h.entry_price}`
      );
    }
    const units = roundTo(
      (initialCapital * (h.weight_pct / 100)) / h.entry_price,
      6
    );
    return {
      ...h,
      units,
    };
  });
}

export function computeDailyNavSeries(params: {
  t0Date: string;
  holdings: readonly AllocatedHolding[];
  benchmarkTicker: string;
  pricesByTicker: ReadonlyMap<string, ReadonlyMap<string, number>>;
}): DailyNavComputationResult {
  const { t0Date, holdings, benchmarkTicker, pricesByTicker } = params;
  if (holdings.length === 0) {
    return { series: [], carryForwardCount: 0, carryForwardEvents: [] };
  }

  const benchSeries = pricesByTicker.get(benchmarkTicker);
  if (!benchSeries || benchSeries.size === 0) {
    throw new Error(`Missing price series for benchmark ${benchmarkTicker}`);
  }

  const benchDatesSorted = Array.from(benchSeries.keys()).sort();
  let benchT0Price: number | undefined = benchSeries.get(t0Date);
  if (benchT0Price === undefined) {
    for (let i = benchDatesSorted.length - 1; i >= 0; i--) {
      if (benchDatesSorted[i] <= t0Date) {
        benchT0Price = benchSeries.get(benchDatesSorted[i]);
        break;
      }
    }
  }
  if (!benchT0Price || benchT0Price <= 0) {
    throw new Error(
      `No benchmark price on or before ${t0Date} for ${benchmarkTicker}`
    );
  }

  const maxBenchDate = benchDatesSorted[benchDatesSorted.length - 1];
  const dateSet = new Set<string>();
  for (const d of benchSeries.keys()) {
    if (d >= t0Date && d <= maxBenchDate) dateSet.add(d);
  }
  for (const h of holdings) {
    const s = pricesByTicker.get(h.yf_ticker);
    if (!s) continue;
    for (const d of s.keys()) {
      if (d >= t0Date && d <= maxBenchDate) dateSet.add(d);
    }
  }
  const tradingDates = Array.from(dateSet).sort();
  if (tradingDates.length === 0) {
    return { series: [], carryForwardCount: 0, carryForwardEvents: [] };
  }

  const lastKnownHoldingPrice = new Map<string, number>();
  for (const h of holdings) {
    lastKnownHoldingPrice.set(h.yf_ticker, h.entry_price);
  }
  let lastKnownBenchPrice = benchT0Price;

  const t0Capital = holdings.reduce(
    (sum, h) => sum + h.units * h.entry_price,
    0
  );
  if (t0Capital <= 0) {
    throw new Error('Portfolio T0 allocated capital must be > 0');
  }

  const series: NavHistoryPoint[] = [];
  const carryForwardEvents: CarryForwardEvent[] = [];

  if (tradingDates[0] > t0Date) {
    series.push({
      trade_date: t0Date,
      nav: 100,
      benchmark_nav: 100,
    });
  }

  for (const tradeDate of tradingDates) {
    let dayCapital = 0;

    for (const h of holdings) {
      const exactPx = pricesByTicker.get(h.yf_ticker)?.get(tradeDate);
      if (exactPx !== undefined && exactPx > 0) {
        lastKnownHoldingPrice.set(h.yf_ticker, exactPx);
        dayCapital += h.units * exactPx;
      } else {
        const carried = lastKnownHoldingPrice.get(h.yf_ticker)!;
        dayCapital += h.units * carried;
        carryForwardEvents.push({
          yf_ticker: h.yf_ticker,
          trade_date: tradeDate,
          carried_price: carried,
        });
      }
    }

    const benchPx = benchSeries.get(tradeDate);
    if (benchPx !== undefined && benchPx > 0) {
      lastKnownBenchPrice = benchPx;
    }

    series.push({
      trade_date: tradeDate,
      nav: roundTo((dayCapital / t0Capital) * 100, 4),
      benchmark_nav: roundTo((lastKnownBenchPrice / benchT0Price) * 100, 4),
    });
  }

  return {
    series,
    carryForwardCount: carryForwardEvents.length,
    carryForwardEvents,
  };
}

export function findNearestPriorPoint(
  sortedSeries: readonly NavHistoryPoint[],
  targetDate: string
): NavHistoryPoint | null {
  let lo = 0;
  let hi = sortedSeries.length - 1;
  let best: NavHistoryPoint | null = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const pt = sortedSeries[mid];
    if (pt.trade_date <= targetDate) {
      best = pt;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function computeMaxDrawdown(
  sortedSeries: readonly NavHistoryPoint[]
): number | null {
  if (sortedSeries.length === 0) return null;
  let peak = sortedSeries[0].nav;
  let maxDd = 0;

  for (const pt of sortedSeries) {
    if (pt.nav > peak) peak = pt.nav;
    if (peak > 0) {
      const dd = ((pt.nav / peak) - 1) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return roundTo(maxDd, 2);
}

export function computeHorizonMetrics(
  navSeries: readonly NavHistoryPoint[],
  t0Date: string
): HorizonMetrics {
  if (navSeries.length === 0) {
    return {
      return_1m: null,
      return_3m: null,
      return_6m: null,
      return_1y: null,
      return_itd: null,
      benchmark_1m: null,
      benchmark_3m: null,
      benchmark_6m: null,
      benchmark_1y: null,
      benchmark_itd: null,
      alpha: null,
      max_drawdown: null,
      elapsed_days: 0,
      as_of_date: null,
    };
  }

  const sorted = [...navSeries].sort((a, b) =>
    a.trade_date.localeCompare(b.trade_date)
  );
  const first = sorted[0];
  const latest = sorted[sorted.length - 1];
  const elapsedDays = Math.max(
    0,
    calendarDaysBetween(t0Date, latest.trade_date)
  );

  const horizonReturn = (
    windowDays: number,
    selector: (pt: NavHistoryPoint) => number
  ): number | null => {
    if (elapsedDays < windowDays) return null;
    const targetDate = addCalendarDays(latest.trade_date, -windowDays);
    const anchor = findNearestPriorPoint(sorted, targetDate);
    if (!anchor) return null;
    const anchorVal = selector(anchor);
    const latestVal = selector(latest);
    if (anchorVal <= 0) return null;
    return roundTo(((latestVal / anchorVal) - 1) * 100, 2);
  };

  const itd =
    first.nav > 0 ? roundTo(((latest.nav / first.nav) - 1) * 100, 2) : null;
  const benchItd =
    first.benchmark_nav > 0
      ? roundTo(((latest.benchmark_nav / first.benchmark_nav) - 1) * 100, 2)
      : null;

  return {
    return_1m: horizonReturn(HORIZON_WINDOWS['1M'], (p) => p.nav),
    return_3m: horizonReturn(HORIZON_WINDOWS['3M'], (p) => p.nav),
    return_6m: horizonReturn(HORIZON_WINDOWS['6M'], (p) => p.nav),
    return_1y: horizonReturn(HORIZON_WINDOWS['1Y'], (p) => p.nav),
    return_itd: itd,
    benchmark_1m: horizonReturn(HORIZON_WINDOWS['1M'], (p) => p.benchmark_nav),
    benchmark_3m: horizonReturn(HORIZON_WINDOWS['3M'], (p) => p.benchmark_nav),
    benchmark_6m: horizonReturn(HORIZON_WINDOWS['6M'], (p) => p.benchmark_nav),
    benchmark_1y: horizonReturn(HORIZON_WINDOWS['1Y'], (p) => p.benchmark_nav),
    benchmark_itd: benchItd,
    alpha:
      itd !== null && benchItd !== null ? roundTo(itd - benchItd, 2) : null,
    max_drawdown: computeMaxDrawdown(sorted),
    elapsed_days: elapsedDays,
    as_of_date: latest.trade_date,
  };
}

export interface BenchmarkAlphaMetrics {
  benchmarkSinceInceptionPct: number | null;
  benchmark3mPct: number | null;
  benchmark6mPct: number | null;
  benchmark1yPct: number | null;
  alphaSinceInceptionPct: number | null;
  alpha3mPct: number | null;
  alpha6mPct: number | null;
  alpha1yPct: number | null;
}

function findNearestPriorPrice(
  sortedDates: readonly string[],
  prices: ReadonlyMap<string, number>,
  targetDate: string,
  maxGapDays: number
): number | null {
  let lo = 0;
  let hi = sortedDates.length - 1;
  let bestDate: string | null = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const d = sortedDates[mid];
    if (d <= targetDate) {
      bestDate = d;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (!bestDate) return null;
  if (calendarDaysBetween(bestDate, targetDate) > maxGapDays) return null;
  const px = prices.get(bestDate);
  return px !== undefined && Number.isFinite(px) && px > 0 ? px : null;
}

/**
 * Computes deterministic excess returns (`portfolio - Nifty 500`) over each portfolio's exact
 * own `[t0Date, asOfDate]` and trailing `3M / 6M / 1Y` windows using `daily_prices` benchmark bars.
 * Returns `null` for any window where benchmark bars are missing or too stale.
 */
export function computeBenchmarkAlphaForWindows(params: {
  t0Date: string;
  asOfDate: string | null;
  elapsedDays: number;
  returns: {
    itd: number | null;
    r3m: number | null;
    r6m: number | null;
    r1y: number | null;
  };
  benchmarkPrices: ReadonlyMap<string, number>;
  maxGapDays?: number;
}): BenchmarkAlphaMetrics {
  const {
    t0Date,
    asOfDate,
    elapsedDays,
    returns,
    benchmarkPrices,
    maxGapDays = 10,
  } = params;

  const empty: BenchmarkAlphaMetrics = {
    benchmarkSinceInceptionPct: null,
    benchmark3mPct: null,
    benchmark6mPct: null,
    benchmark1yPct: null,
    alphaSinceInceptionPct: null,
    alpha3mPct: null,
    alpha6mPct: null,
    alpha1yPct: null,
  };

  if (!asOfDate || benchmarkPrices.size === 0) return empty;

  const sortedDates = Array.from(benchmarkPrices.keys()).sort();
  const endPx = findNearestPriorPrice(
    sortedDates,
    benchmarkPrices,
    asOfDate,
    maxGapDays
  );
  if (endPx === null) return empty;

  const calcWindow = (
    portfolioReturn: number | null,
    anchorTargetDate: string,
    requiredElapsedDays: number
  ): { bench: number | null; alpha: number | null } => {
    if (portfolioReturn === null || elapsedDays < requiredElapsedDays) {
      return { bench: null, alpha: null };
    }
    const startPx = findNearestPriorPrice(
      sortedDates,
      benchmarkPrices,
      anchorTargetDate,
      maxGapDays
    );
    if (startPx === null) {
      return { bench: null, alpha: null };
    }
    const bench = roundTo(((endPx / startPx) - 1) * 100, 2);
    return {
      bench,
      alpha: roundTo(portfolioReturn - bench, 2),
    };
  };

  const itd = calcWindow(returns.itd, t0Date, 0);
  const w3m = calcWindow(
    returns.r3m,
    addCalendarDays(asOfDate, -HORIZON_WINDOWS['3M']),
    HORIZON_WINDOWS['3M']
  );
  const w6m = calcWindow(
    returns.r6m,
    addCalendarDays(asOfDate, -HORIZON_WINDOWS['6M']),
    HORIZON_WINDOWS['6M']
  );
  const w1y = calcWindow(
    returns.r1y,
    addCalendarDays(asOfDate, -HORIZON_WINDOWS['1Y']),
    HORIZON_WINDOWS['1Y']
  );

  return {
    benchmarkSinceInceptionPct: itd.bench,
    benchmark3mPct: w3m.bench,
    benchmark6mPct: w6m.bench,
    benchmark1yPct: w1y.bench,
    alphaSinceInceptionPct: itd.alpha,
    alpha3mPct: w3m.alpha,
    alpha6mPct: w6m.alpha,
    alpha1yPct: w1y.alpha,
  };
}

export function computeBenchmarkWindowReturns(
  pricesMap: ReadonlyMap<string, number>
): BenchmarkWindowReturns {
  if (pricesMap.size === 0) {
    return {
      return_1m: null,
      return_3m: null,
      return_6m: null,
      return_1y: null,
      as_of_date: null,
    };
  }

  const series: NavHistoryPoint[] = Array.from(pricesMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([trade_date, px]) => ({
      trade_date,
      nav: px,
      benchmark_nav: px,
    }));

  const first = series[0];
  const latest = series[series.length - 1];
  const metrics = computeHorizonMetrics(series, first.trade_date);

  return {
    return_1m: metrics.return_1m,
    return_3m: metrics.return_3m,
    return_6m: metrics.return_6m,
    return_1y: metrics.return_1y,
    as_of_date: latest.trade_date,
  };
}

export function computeHoldingsAnalytics(
  holdings: readonly AllocatedHolding[],
  pricesByTicker: ReadonlyMap<string, ReadonlyMap<string, number>>,
  asOfDate: string
): HoldingAnalytics[] {
  const totalEntryCapital = holdings.reduce(
    (sum, h) => sum + h.units * h.entry_price,
    0
  );

  return holdings.map((h) => {
    const tickerPrices = pricesByTicker.get(h.yf_ticker);
    let latestPrice = h.entry_price;

    if (tickerPrices && tickerPrices.size > 0) {
      const exact = tickerPrices.get(asOfDate);
      if (exact !== undefined && exact > 0) {
        latestPrice = exact;
      } else {
        const dates = Array.from(tickerPrices.keys()).sort();
        for (let i = dates.length - 1; i >= 0; i--) {
          if (dates[i] <= asOfDate) {
            const px = tickerPrices.get(dates[i]);
            if (px !== undefined && px > 0) {
              latestPrice = px;
              break;
            }
          }
        }
      }
    }

    const stockReturnPct =
      Number.isFinite(h.entry_price) && h.entry_price > 0
        ? roundTo(((latestPrice / h.entry_price) - 1) * 100, 2)
        : 0;
    const entryVal = h.units * h.entry_price;
    const latestVal = h.units * latestPrice;
    const contributionPct =
      totalEntryCapital > 0
        ? roundTo(((latestVal - entryVal) / totalEntryCapital) * 100, 2)
        : 0;

    return {
      symbol: h.symbol,
      yf_ticker: h.yf_ticker,
      weight_pct: h.weight_pct,
      entry_price: h.entry_price,
      units: h.units,
      latest_price: latestPrice,
      stock_return_pct: stockReturnPct,
      contribution_pct: contributionPct,
    };
  });
}
