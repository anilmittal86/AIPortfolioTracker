import { describe, expect, it } from 'vitest';
import { NIFTY_500_BENCHMARK } from './benchmarks';

describe('Single Nifty 500 Benchmark Configuration', () => {
  it('configures Nifty 500 (^CRSLDX) as the sole benchmark', () => {
    expect(NIFTY_500_BENCHMARK.name).toBe('Nifty 500');
    expect(NIFTY_500_BENCHMARK.yfTicker).toBe('^CRSLDX');
  });
});
