import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_BY_UNIVERSE,
  resolveBenchmarkByTicker,
  resolveBenchmarkByUniverse,
} from './benchmarks';

describe('NSE Benchmark Mapping', () => {
  it('maps all 5 verified NSE benchmarks accurately', () => {
    expect(BENCHMARK_BY_UNIVERSE['NIFTY 500'].yfTicker).toBe('^CRSLDX');
    expect(BENCHMARK_BY_UNIVERSE['NIFTY 50'].yfTicker).toBe('^NSEI');
    expect(BENCHMARK_BY_UNIVERSE['NIFTY 50'].fallbackYfTicker).toBe(
      'NIFTYBEES.NS'
    );
    expect(BENCHMARK_BY_UNIVERSE['NIFTY MIDCAP 150'].yfTicker).toBe(
      'MID150BEES.NS'
    );
    expect(BENCHMARK_BY_UNIVERSE['NIFTY SMALLCAP 250'].yfTicker).toBe(
      'HDFCSML250.NS'
    );
    expect(BENCHMARK_BY_UNIVERSE['NIFTY SMALLCAP 250'].fallbackYfTicker).toBe(
      'SMALLCAP.NS'
    );
    expect(BENCHMARK_BY_UNIVERSE['NIFTY 200'].yfTicker).toBe('^CNX200');
  });

  it('resolves benchmarks case-insensitively and by fallback ticker', () => {
    expect(resolveBenchmarkByUniverse('nifty smallcap 250').yfTicker).toBe(
      'HDFCSML250.NS'
    );
    expect(resolveBenchmarkByTicker('SMALLCAP.NS')?.universe).toBe(
      'NIFTY SMALLCAP 250'
    );
    expect(resolveBenchmarkByTicker('NIFTYBEES.NS')?.universe).toBe('NIFTY 50');
  });
});
