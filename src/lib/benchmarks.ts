export interface BenchmarkDefinition {
  universe: string;
  displayName: string;
  yfTicker: string;
  fallbackYfTicker?: string;
}

export const BENCHMARK_DEFINITIONS: readonly BenchmarkDefinition[] = [
  {
    universe: 'NIFTY 500',
    displayName: 'Nifty 500',
    yfTicker: '^CRSLDX',
  },
  {
    universe: 'NIFTY 50',
    displayName: 'Nifty 50',
    yfTicker: '^NSEI',
    fallbackYfTicker: 'NIFTYBEES.NS',
  },
  {
    universe: 'NIFTY MIDCAP 150',
    displayName: 'Nifty Midcap 150',
    yfTicker: 'MID150BEES.NS',
  },
  {
    universe: 'NIFTY SMALLCAP 250',
    displayName: 'Nifty Smallcap 250',
    yfTicker: 'HDFCSML250.NS',
    fallbackYfTicker: 'SMALLCAP.NS',
  },
  {
    universe: 'NIFTY 200',
    displayName: 'Nifty 200',
    yfTicker: '^CNX200',
  },
] as const;

export const BENCHMARK_BY_UNIVERSE: Record<string, BenchmarkDefinition> =
  Object.fromEntries(BENCHMARK_DEFINITIONS.map((b) => [b.universe, b]));

export const BENCHMARK_BY_TICKER: Record<string, BenchmarkDefinition> = (() => {
  const map: Record<string, BenchmarkDefinition> = {};
  for (const b of BENCHMARK_DEFINITIONS) {
    map[b.yfTicker] = b;
    if (b.fallbackYfTicker) {
      map[b.fallbackYfTicker] = b;
    }
  }
  return map;
})();

export const TARGET_UNIVERSES = BENCHMARK_DEFINITIONS.map((b) => b.universe);

export function resolveBenchmarkByUniverse(
  universe: string
): BenchmarkDefinition {
  const normalized = universe.trim().toUpperCase();
  return (
    BENCHMARK_BY_UNIVERSE[normalized] ?? BENCHMARK_BY_UNIVERSE['NIFTY 500']
  );
}

export function resolveBenchmarkByTicker(
  ticker: string
): BenchmarkDefinition | undefined {
  return BENCHMARK_BY_TICKER[ticker.trim().toUpperCase()] ?? BENCHMARK_BY_TICKER[ticker.trim()];
}
