import { describe, expect, it } from 'vitest';
import { roundPercentagesTo100 } from './rounding';

describe('roundPercentagesTo100 (largest-remainder method)', () => {
  it('ensures [0, 24.55, 75.45] rounds to [0, 24.5, 75.5] summing to 100.0', () => {
    const out = roundPercentagesTo100([0, 24.55, 75.45], 1);
    expect(out).toEqual([0, 24.5, 75.5]);
    const sum = out.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(100, 6);
  });

  it('ensures [33.333, 33.333, 33.334] rounds to [33.3, 33.3, 33.4]', () => {
    expect(roundPercentagesTo100([33.333, 33.333, 33.334], 1)).toEqual([
      33.3, 33.3, 33.4,
    ]);
  });

  it('never gives a remainder bump to zero-value buckets', () => {
    expect(roundPercentagesTo100([0, 0, 100], 1)).toEqual([0, 0, 100]);
  });

  it('handles empty and all-zero inputs cleanly', () => {
    expect(roundPercentagesTo100([], 1)).toEqual([]);
    expect(roundPercentagesTo100([0, 0, 0], 1)).toEqual([0, 0, 0]);
  });
});
