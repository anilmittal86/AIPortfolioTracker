export const SUPPORTED_MARKETS = ['IN', 'US'] as const;
export type MarketCode = (typeof SUPPORTED_MARKETS)[number];

export type MarketCurrency = 'INR' | 'USD';

export interface MarketConfig {
  code: MarketCode;
  label: string;
  exchangeLabel: string;
  currency: MarketCurrency;
  currencySymbol: string;
  locale: string;
  initialCapital: number;
  benchmarkSymbol: string;
  benchmarkName: string;
  yfSuffix: string;
  timezone: string;
  eodCutoffHour: number;
  eodCutoffMinute: number;
  cronScheduleLabel: string;
  universes: readonly string[];
}

export const MARKET_REGISTRY: Record<MarketCode, MarketConfig> = {
  IN: {
    code: 'IN',
    label: 'India',
    exchangeLabel: 'NSE',
    currency: 'INR',
    currencySymbol: '₹',
    locale: 'en-IN',
    initialCapital: 1_000_000,
    benchmarkSymbol: '^CRSLDX',
    benchmarkName: 'Nifty 500',
    yfSuffix: '.NS',
    timezone: 'Asia/Kolkata',
    eodCutoffHour: 16,
    eodCutoffMinute: 0,
    cronScheduleLabel: 'IN: 17:30 IST (Mon–Fri)',
    universes: [
      'Nifty 500',
      'Nifty Next 50',
      'Nifty 100',
      'Nifty Midcap 150',
      'Nifty Smallcap 250',
      'Nifty Microcap 250',
      'Multi-Cap',
    ],
  },
  US: {
    code: 'US',
    label: 'US',
    exchangeLabel: 'NYSE / NASDAQ',
    currency: 'USD',
    currencySymbol: '$',
    locale: 'en-US',
    initialCapital: 100_000,
    benchmarkSymbol: '^SP500TR',
    benchmarkName: 'S&P 500 (TR)',
    yfSuffix: '',
    timezone: 'America/New_York',
    eodCutoffHour: 16,
    eodCutoffMinute: 30,
    cronScheduleLabel: 'US: 22:00 UTC (Mon–Fri)',
    universes: [
      'S&P 500',
      'Nasdaq 100',
      'Russell 2000',
      'Russell 1000',
      'S&P MidCap 400',
      'S&P SmallCap 600',
      'US All-Cap',
    ],
  },
};

export function isSupportedMarket(value: unknown): value is MarketCode {
  return (
    typeof value === 'string' &&
    (SUPPORTED_MARKETS as readonly string[]).includes(value.trim().toUpperCase())
  );
}

export function normalizeMarketCode(market?: string | null): MarketCode {
  const upper = market?.trim().toUpperCase();
  if (upper === 'US') return 'US';
  return 'IN';
}

export function getMarketConfig(market?: string | null): MarketConfig {
  return MARKET_REGISTRY[normalizeMarketCode(market)];
}

export function inferMarketFromYfTicker(yfTicker: string): MarketCode {
  const upper = yfTicker.trim().toUpperCase();
  if (
    upper.endsWith('.NS') ||
    upper.endsWith('.BO') ||
    upper === '^CRSLDX'
  ) {
    return 'IN';
  }
  return 'US';
}

export function getMarketConfigByBenchmark(
  benchmarkSymbol?: string | null
): MarketConfig {
  const upper = benchmarkSymbol?.trim().toUpperCase();
  if (upper === MARKET_REGISTRY.US.benchmarkSymbol) {
    return MARKET_REGISTRY.US;
  }
  return MARKET_REGISTRY.IN;
}

export function formatCurrencyAmount(
  value: number | null | undefined,
  currencyOrMarket: string | null | undefined = 'INR',
  options?: { decimals?: number }
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const upper = currencyOrMarket?.trim().toUpperCase();
  const market: MarketCode =
    upper === 'USD' || upper === 'US' ? 'US' : 'IN';
  const cfg = MARKET_REGISTRY[market];
  const decimals = options?.decimals ?? 2;
  return `${cfg.currencySymbol}${value.toLocaleString(cfg.locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function getAllCanonicalUniverses(): readonly string[] {
  return [
    ...MARKET_REGISTRY.IN.universes,
    ...MARKET_REGISTRY.US.universes,
  ];
}
