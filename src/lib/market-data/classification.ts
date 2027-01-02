import type { AmfiCategory } from '@/db/schema';
import type { MarketCode } from '@/lib/markets/registry';
import { roundPercentagesTo100 } from '@/lib/portfolios/rounding';

export type MarketCapBucket = AmfiCategory | 'Unclassified';

export const MARKET_CAP_BUCKET_ORDER: readonly MarketCapBucket[] = [
  'Large Cap',
  'Mid Cap',
  'Small Cap',
  'Unclassified',
] as const;

export interface MarketCapSettings {
  large_cap_cutoff_cr: number;
  mid_cap_cutoff_cr: number;
  cutoffs_label: string;
  us_large_cap_cutoff_bn?: number;
  us_mid_cap_cutoff_bn?: number;
  us_cutoffs_label?: string;
}

export const DEFAULT_MARKET_CAP_SETTINGS: MarketCapSettings = {
  large_cap_cutoff_cr: 106300,
  mid_cap_cutoff_cr: 33500,
  cutoffs_label: 'AMFI Jul 2026',
  us_large_cap_cutoff_bn: 22.7,
  us_mid_cap_cutoff_bn: 8.0,
  us_cutoffs_label: 'S&P 1500 Cutoffs',
};

export interface TickerMetadataInput {
  sector?: string | null;
  industry?: string | null;
  market_cap_inr?: number | null;
  market_cap_local?: number | null;
  amfi_category?: AmfiCategory | string | null;
  amfi_rank?: number | null;
  amfi_period?: string | null;
}

export interface HoldingForComposition {
  symbol: string;
  weight_pct: number;
  entry_price: number;
  latest_price: number;
  sector?: string | null;
  industry?: string | null;
  market_cap_inr?: number | null;
  market_cap_local?: number | null;
  amfi_category?: AmfiCategory | string | null;
  amfi_period?: string | null;
  market_cap_bucket?: MarketCapBucket;
}

export interface DriftedWeightItem {
  symbol: string;
  entry_weight_pct: number;
  current_weight_pct: number;
}

export interface CompositionBucket {
  label: string;
  weight_pct: number;
  count: number;
  symbols: string[];
}

export interface PortfolioCompositionSummary {
  market_cap_buckets: CompositionBucket[];
  sector_buckets: CompositionBucket[];
  total_holdings: number;
  classification_label: string;
  amfi_backed_count: number;
  unclassified_cap_count: number;
  unclassified_sector_count: number;
  drifted_weights: DriftedWeightItem[];
}

function isValidAmfiCategory(value: unknown): value is AmfiCategory {
  return value === 'Large Cap' || value === 'Mid Cap' || value === 'Small Cap';
}

/** Formats an AMFI period label cleanly without duplicating the "AMFI " prefix. */
export function formatAmfiPeriodLabel(rawPeriod: string | null | undefined): string {
  const cleaned = (rawPeriod ?? '')
    .trim()
    .replace(/^amfi\b[\s:-]*/i, '')
    .trim();
  if (!cleaned) return 'AMFI Official List';
  return `AMFI ${cleaned}`;
}

/** Picks the most frequent non-empty AMFI period (tie-break newest/lexicographically descending). */
export function pickMostFrequentAmfiPeriod(
  periods: ReadonlyArray<string | null | undefined>
): string | null {
  const counts = new Map<string, number>();
  for (const p of periods) {
    const cleaned = p?.trim();
    if (!cleaned) continue;
    counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = -1;
  for (const [period, count] of counts.entries()) {
    if (
      count > bestCount ||
      (count === bestCount && best !== null && period.localeCompare(best) > 0)
    ) {
      best = period;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Classification precedence:
 * - IN: 1. Official AMFI category (`amfi_category`), 2. `market_cap_local ?? market_cap_inr` (INR Cr via / 1e7) vs DB cutoffs, 3. 'Unclassified'.
 * - US: 1. `market_cap_local` (USD Billions via / 1e9) vs `us_large_cap_cutoff_bn` / `us_mid_cap_cutoff_bn`, 2. 'Unclassified'.
 */
export function classifyMarketCap(
  meta: TickerMetadataInput | null | undefined,
  settings: MarketCapSettings = DEFAULT_MARKET_CAP_SETTINGS,
  market: MarketCode = 'IN'
): MarketCapBucket {
  if (market === 'US') {
    const mcapUsd = meta?.market_cap_local;
    if (
      typeof mcapUsd === 'number' &&
      Number.isFinite(mcapUsd) &&
      mcapUsd > 0
    ) {
      const mcapBn = mcapUsd / 1e9;
      const largeCutoff =
        settings.us_large_cap_cutoff_bn ??
        DEFAULT_MARKET_CAP_SETTINGS.us_large_cap_cutoff_bn!;
      const midCutoff =
        settings.us_mid_cap_cutoff_bn ??
        DEFAULT_MARKET_CAP_SETTINGS.us_mid_cap_cutoff_bn!;
      if (mcapBn >= largeCutoff) return 'Large Cap';
      if (mcapBn >= midCutoff) return 'Mid Cap';
      return 'Small Cap';
    }
    return 'Unclassified';
  }

  if (meta && isValidAmfiCategory(meta.amfi_category)) {
    return meta.amfi_category;
  }

  const mcapInr = meta?.market_cap_local ?? meta?.market_cap_inr;
  if (
    typeof mcapInr === 'number' &&
    Number.isFinite(mcapInr) &&
    mcapInr > 0
  ) {
    const mcapCr = mcapInr / 1e7;
    if (mcapCr >= settings.large_cap_cutoff_cr) return 'Large Cap';
    if (mcapCr >= settings.mid_cap_cutoff_cr) return 'Mid Cap';
    return 'Small Cap';
  }

  return 'Unclassified';
}

export function classifySector(
  meta: Pick<TickerMetadataInput, 'sector'> | null | undefined
): string {
  const sector = meta?.sector?.trim();
  return sector && sector.length > 0 ? sector : 'Unclassified';
}

export function computeCurrentDriftedWeights(
  holdings: ReadonlyArray<{
    symbol: string;
    weight_pct: number;
    entry_price: number;
    latest_price: number;
  }>
): DriftedWeightItem[] {
  if (holdings.length === 0) return [];

  const rawItems = holdings.map((h) => {
    const baseWeight =
      Number.isFinite(h.weight_pct) && h.weight_pct > 0 ? h.weight_pct : 0;
    const hasValidPrices =
      Number.isFinite(h.entry_price) &&
      h.entry_price > 0 &&
      Number.isFinite(h.latest_price) &&
      h.latest_price > 0;
    const driftedRaw = hasValidPrices
      ? baseWeight * (h.latest_price / h.entry_price)
      : baseWeight;
    return {
      symbol: h.symbol,
      entry_weight_pct: baseWeight,
      drifted_raw: driftedRaw,
    };
  });

  const rawTotal = rawItems.reduce((sum, item) => sum + item.drifted_raw, 0);
  if (rawTotal > 0 && Number.isFinite(rawTotal)) {
    return rawItems.map((item) => ({
      symbol: item.symbol,
      entry_weight_pct: item.entry_weight_pct,
      current_weight_pct: (item.drifted_raw / rawTotal) * 100,
    }));
  }

  const entryTotal = rawItems.reduce(
    (sum, item) => sum + item.entry_weight_pct,
    0
  );
  if (entryTotal > 0) {
    return rawItems.map((item) => ({
      symbol: item.symbol,
      entry_weight_pct: item.entry_weight_pct,
      current_weight_pct: (item.entry_weight_pct / entryTotal) * 100,
    }));
  }

  const equal = 100 / rawItems.length;
  return rawItems.map((item) => ({
    symbol: item.symbol,
    entry_weight_pct: item.entry_weight_pct,
    current_weight_pct: equal,
  }));
}

export function buildPortfolioComposition(
  holdings: ReadonlyArray<HoldingForComposition>,
  settings: MarketCapSettings = DEFAULT_MARKET_CAP_SETTINGS,
  market: MarketCode = 'IN'
): PortfolioCompositionSummary {
  const drifted = computeCurrentDriftedWeights(holdings);
  const weightBySymbol = new Map<string, number>();
  for (const d of drifted) {
    weightBySymbol.set(d.symbol, d.current_weight_pct);
  }

  const capBuckets = new Map<
    MarketCapBucket,
    { weight: number; count: number; symbols: string[] }
  >([
    ['Large Cap', { weight: 0, count: 0, symbols: [] }],
    ['Mid Cap', { weight: 0, count: 0, symbols: [] }],
    ['Small Cap', { weight: 0, count: 0, symbols: [] }],
    ['Unclassified', { weight: 0, count: 0, symbols: [] }],
  ]);
  const sectorBuckets = new Map<
    string,
    { weight: number; count: number; symbols: string[] }
  >();

  let amfiBackedCount = 0;
  const amfiPeriods: Array<string | null | undefined> = [];
  let unclassifiedCapCount = 0;
  let unclassifiedSectorCount = 0;

  for (const h of holdings) {
    const w = weightBySymbol.get(h.symbol) ?? 0;
    const isAmfi = market === 'IN' && isValidAmfiCategory(h.amfi_category);
    if (isAmfi) {
      amfiBackedCount++;
      if (h.amfi_period?.trim()) {
        amfiPeriods.push(h.amfi_period);
      }
    }

    const cap = h.market_cap_bucket ?? classifyMarketCap(h, settings, market);
    if (cap === 'Unclassified') unclassifiedCapCount++;
    const capEntry = capBuckets.get(cap)!;
    capEntry.weight += w;
    capEntry.count += 1;
    capEntry.symbols.push(h.symbol);

    const sector = classifySector(h);
    if (sector === 'Unclassified') unclassifiedSectorCount++;
    const secEntry = sectorBuckets.get(sector) ?? {
      weight: 0,
      count: 0,
      symbols: [],
    };
    secEntry.weight += w;
    secEntry.count += 1;
    secEntry.symbols.push(h.symbol);
    sectorBuckets.set(sector, secEntry);
  }

  const visibleCapEntries: Array<{
    label: MarketCapBucket;
    weight: number;
    count: number;
    symbols: string[];
  }> = [];
  for (const label of MARKET_CAP_BUCKET_ORDER) {
    const entry = capBuckets.get(label)!;
    if (label === 'Unclassified' && entry.count === 0) continue;
    visibleCapEntries.push({
      label,
      weight: entry.weight,
      count: entry.count,
      symbols: entry.symbols,
    });
  }
  const roundedCapWeights = roundPercentagesTo100(
    visibleCapEntries.map((e) => e.weight),
    1
  );
  const marketCapList: CompositionBucket[] = visibleCapEntries.map(
    (entry, idx) => ({
      label: entry.label,
      weight_pct: roundedCapWeights[idx] ?? 0,
      count: entry.count,
      symbols: entry.symbols,
    })
  );

  const sortedSectorEntries = Array.from(sectorBuckets.entries())
    .map(([label, entry]) => ({
      label,
      weight: entry.weight,
      count: entry.count,
      symbols: entry.symbols,
    }))
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });
  const roundedSectorWeights = roundPercentagesTo100(
    sortedSectorEntries.map((e) => e.weight),
    1
  );
  const sectorList: CompositionBucket[] = sortedSectorEntries.map(
    (entry, idx) => ({
      label: entry.label,
      weight_pct: roundedSectorWeights[idx] ?? 0,
      count: entry.count,
      symbols: entry.symbols,
    })
  );

  const amfiPeriod = pickMostFrequentAmfiPeriod(amfiPeriods);
  const amfiLabel = amfiPeriod
    ? formatAmfiPeriodLabel(amfiPeriod)
    : 'AMFI Official List';
  const usCutoffsLabel =
    settings.us_cutoffs_label?.trim() ||
    DEFAULT_MARKET_CAP_SETTINGS.us_cutoffs_label!;
  const classificationLabel =
    market === 'US'
      ? `Yahoo spot (${usCutoffsLabel})`
      : amfiBackedCount > 0 && amfiBackedCount === holdings.length
        ? amfiLabel
        : amfiBackedCount > 0
          ? `${amfiLabel} + Yahoo spot (${settings.cutoffs_label} cutoffs)`
          : `Yahoo spot (${settings.cutoffs_label} cutoffs)`;

  return {
    market_cap_buckets: marketCapList,
    sector_buckets: sectorList,
    total_holdings: holdings.length,
    classification_label: classificationLabel,
    amfi_backed_count: amfiBackedCount,
    unclassified_cap_count: unclassifiedCapCount,
    unclassified_sector_count: unclassifiedSectorCount,
    drifted_weights: drifted,
  };
}
