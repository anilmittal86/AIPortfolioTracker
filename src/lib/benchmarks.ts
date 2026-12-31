import { MARKET_REGISTRY } from '@/lib/markets/registry';

export const NIFTY_500_BENCHMARK = {
  name: MARKET_REGISTRY.IN.benchmarkName,
  yfTicker: MARKET_REGISTRY.IN.benchmarkSymbol,
} as const;

export const SP_500_TR_BENCHMARK = {
  name: MARKET_REGISTRY.US.benchmarkName,
  yfTicker: MARKET_REGISTRY.US.benchmarkSymbol,
} as const;
