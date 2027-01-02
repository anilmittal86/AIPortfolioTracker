import { describe, expect, it } from 'vitest';
import {
  computeHoldingDailyTurnover,
  computePortfolioFundamentals,
  formatTurnover,
  sanitizePriceToBook,
  weightedMedian,
  type HoldingForFundamentals,
} from './fundamentals';

describe('portfolio fundamentals aggregator', () => {
  it('computes midpoint-interpolated weighted median with no cliff jump around 50%', () => {
    // Points at 10 (w=0.5) and 30 (w=0.5): mids are 0.25 and 0.75 -> 0.5 sits halfway -> 20
    expect(
      weightedMedian([
        { value: 10, weight: 50 },
        { value: 30, weight: 50 },
      ])
    ).toBeCloseTo(20, 6);

    // Points at 0.08 (15), 0.12 (60), 0.24 (25):
    // cum = [0.15, 0.75, 1.00], mids = [0.075, 0.45, 0.875]
    // 0.5 interpolates between (0.45, 0.12) and (0.875, 0.24):
    // t = 0.05 / 0.425 = 0.117647..., value = 0.12 + t * 0.12 = 0.1341176...
    expect(
      weightedMedian([
        { value: 0.08, weight: 15 },
        { value: 0.12, weight: 60 },
        { value: 0.24, weight: 25 },
      ])
    ).toBeCloseTo(0.12 + (0.05 / 0.425) * 0.12, 6);

    // Smooth midpoint interpolation near endpoints (no cliff jump):
    // [{5, 90}, {50, 10}] -> mids = [0.45, 0.95], t = 0.05/0.5 = 0.1 -> 9.5
    expect(
      weightedMedian([
        { value: 5, weight: 90 },
        { value: 50, weight: 10 },
      ])
    ).toBeCloseTo(9.5, 6);
    // [{5, 10}, {50, 90}] -> mids = [0.05, 0.55], t = 0.45/0.5 = 0.9 -> 45.5
    expect(
      weightedMedian([
        { value: 5, weight: 10 },
        { value: 50, weight: 90 },
      ])
    ).toBeCloseTo(45.5, 6);
    // Exact single-point clamp
    expect(weightedMedian([{ value: 42, weight: 10 }])).toBe(42);
  });

  it('computes outlier-resistant harmonic P/E & P/B, median ROE vs mean ROE, implied ROE, and breadth counters', () => {
    const holdings: HoldingForFundamentals[] = [
      {
        weight_pct: 50,
        latest_price: 100,
        sector: 'Technology',
        fundamentals: {
          trailing_pe: 20,
          forward_pe: null,
          price_to_book: 4,
          roe: 0.25,
          dividend_yield: 0.01,
          revenue_growth_yoy: 0.15,
          earnings_growth_yoy: 0.2,
          debt_to_equity: 0.1,
          insiders_pct: 0.5,
          institutions_pct: 0.3,
          avg_daily_volume: 1_000_000,
          market_cap: 1e11,
          fetched_at: '2027-01-01T00:00:00.000Z',
        },
      },
      {
        weight_pct: 50,
        latest_price: 100,
        sector: 'Metals',
        fundamentals: {
          trailing_pe: 200,
          forward_pe: null,
          price_to_book: 20,
          roe: 1.5, // thin-book outlier (like HINDZINC)
          dividend_yield: null,
          revenue_growth_yoy: -0.1,
          earnings_growth_yoy: -0.25,
          debt_to_equity: 0.5,
          insiders_pct: 0.4,
          institutions_pct: 0.2,
          avg_daily_volume: 1_000_000,
          market_cap: 5e10,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
      {
        weight_pct: 25,
        latest_price: 50,
        sector: 'Healthcare',
        fundamentals: {
          trailing_pe: -15, // excluded from harmonic mean
          forward_pe: null,
          price_to_book: null,
          roe: 0.22,
          dividend_yield: null,
          revenue_growth_yoy: null,
          earnings_growth_yoy: null,
          debt_to_equity: null,
          insiders_pct: null,
          institutions_pct: null,
          avg_daily_volume: null,
          market_cap: null, // missing dividend yield NOT coerced to 0
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
    ];

    const res = computePortfolioFundamentals(holdings, 'IN');

    // Harmonic mean of 20 and 200 with equal weights = 2 / (1/20 + 1/200)
    const expectedPe = 2 / (1 / 20 + 1 / 200);
    const expectedPb = 2 / (1 / 4 + 1 / 20);
    expect(res.weighted_pe).toBeCloseTo(expectedPe, 6);
    expect(res.pe_coverage).toEqual({ covered: 2, total: 3 });
    expect(res.weighted_pb).toBeCloseTo(expectedPb, 6);
    expect(res.implied_roe).toBeCloseTo(expectedPb / expectedPe, 6);

    // Weighted mean inflated by 150% outlier (40% wt) vs midpoint median ROE:
    // sorted [(0.22, w=0.2), (0.25, w=0.4), (1.50, w=0.4)] -> mids [0.1, 0.4, 0.8]
    // median = 0.25 + ((0.5 - 0.4) / 0.4) * (1.50 - 0.25) = 0.5625 < 0.744 mean
    expect(res.weighted_roe).toBeCloseTo(0.744, 6);
    expect(res.median_roe).toBeCloseTo(0.5625, 6);
    expect(res.median_roe!).toBeLessThan(res.weighted_roe!);
    expect(res.roe_coverage).toEqual({ covered: 3, total: 3 });

    // Breadth counters
    expect(res.profit_neg_count).toBe(1);
    expect(res.profit_total_count).toBe(2);
    expect(res.sales_neg_count).toBe(1);
    expect(res.sales_total_count).toBe(2);

    // Holding 2 flagged for negative earnings_growth_yoy
    expect(res.flagged_holdings_count).toBe(1);

    // Holding 2 has market_cap > 0 (0% div yield), Holding 3 has null market_cap (excluded)
    expect(res.weighted_dividend_yield).toBeCloseTo(0.005, 6);
    expect(res.dividend_yield_coverage).toEqual({ covered: 2, total: 3 });

    expect(res.weighted_insiders_pct).toBeCloseTo(0.45, 6);
    expect(res.weighted_institutions_pct).toBeCloseTo(0.25, 6);
    expect(res.weighted_public_pct).toBeCloseTo(0.3, 6);
    expect(res.ownership_coverage).toEqual({ covered: 2, total: 3 });
    expect(res.as_of).toBe('2027-01-02T00:00:00.000Z');
  });

  it('excludes Financial Services from D/E flags and counts < ₹5 Cr / < $2M liquidity flags', () => {
    const holdings: HoldingForFundamentals[] = [
      {
        weight_pct: 60,
        latest_price: 1000,
        sector: 'Financial Services',
        fundamentals: {
          trailing_pe: 18,
          forward_pe: null,
          price_to_book: 2.5,
          roe: 0.16,
          dividend_yield: 0.01,
          revenue_growth_yoy: 0.12,
          earnings_growth_yoy: 0.14,
          debt_to_equity: 4.8, // excluded from both median AND flag check
          insiders_pct: 0.25,
          institutions_pct: 0.55,
          avg_daily_volume: 100_000, // ₹10 Cr (liquid)
          market_cap: 1e12,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
      {
        weight_pct: 25,
        latest_price: 500,
        sector: 'Industrials',
        fundamentals: {
          trailing_pe: 30,
          forward_pe: null,
          price_to_book: 6,
          roe: 0.22,
          dividend_yield: 0.005,
          revenue_growth_yoy: 0.24,
          earnings_growth_yoy: 0.35,
          debt_to_equity: 0.2,
          insiders_pct: 0.55,
          institutions_pct: 0.25,
          avg_daily_volume: 20_000, // ₹1 Cr (< ₹5 Cr illiquid flag!)
          market_cap: 2e11,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
      {
        weight_pct: 15,
        latest_price: 200,
        sector: 'Technology',
        fundamentals: {
          trailing_pe: 40,
          forward_pe: null,
          price_to_book: 8,
          roe: 0.1, // < 12% low ROE flag!
          dividend_yield: 0.02,
          revenue_growth_yoy: 0.08,
          earnings_growth_yoy: 0.05,
          debt_to_equity: 1.2, // > 1.0x non-fin D/E flag!
          insiders_pct: 0.4,
          institutions_pct: 0.4,
          avg_daily_volume: 500_000, // ₹10 Cr
          market_cap: 3e11,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
    ];

    const inSummary = computePortfolioFundamentals(holdings, 'IN');
    // Financial Services D/E excluded -> weighted median of [0.2 @ 25, 1.2 @ 15]:
    // w=[0.625, 0.375], mids=[0.3125, 0.8125]
    // 0.5 -> t = (0.5 - 0.3125) / 0.5 = 0.375 -> 0.2 + 0.375 * 1.0 = 0.575
    expect(inSummary.median_debt_to_equity_ex_fin).toBeCloseTo(0.575, 6);
    expect(inSummary.de_coverage).toEqual({ covered: 2, total: 2 });
    expect(inSummary.financial_excluded_count).toBe(1);
    expect(inSummary.low_liquidity_count).toBe(1);
    // Holding 1 (Financial Services) is clean; Holding 2 (illiquid) + Holding 3 (low ROE + high D/E) = 2 flags
    expect(inSummary.flagged_holdings_count).toBe(2);

    const usTurnover = computeHoldingDailyTurnover(50_000, 100);
    expect(usTurnover).toBe(5_000_000);
    expect(formatTurnover(usTurnover, 'US', { includePerDay: true })).toBe(
      '$5.0M/day'
    );
  });

  it('handles zero holdings cleanly without NaN', () => {
    const empty = computePortfolioFundamentals([], 'IN');
    expect(empty.weighted_pe).toBeNull();
    expect(empty.median_roe).toBeNull();
    expect(empty.implied_roe).toBeNull();
    expect(empty.profit_neg_count).toBe(0);
    expect(empty.profit_total_count).toBe(0);
    expect(empty.flagged_holdings_count).toBe(0);
    expect(empty.as_of).toBeNull();
  });

  it('sanitizes corrupt dual-class P/B values and preserves legitimate deep-value ratios', () => {
    expect(sanitizePriceToBook(0.0012)).toBeNull(); // BRK-B unit mismatch
    expect(sanitizePriceToBook(0.04)).toBeNull(); // < 0.05 floor
    expect(sanitizePriceToBook(0.1, 20, 0.12)).toBeNull(); // implied 2.4 / 0.10 = 24x > 10
    expect(sanitizePriceToBook(0)).toBeNull();
    expect(sanitizePriceToBook(-1.5)).toBeNull();
    expect(sanitizePriceToBook(Number.NaN)).toBeNull();
    expect(sanitizePriceToBook(null)).toBeNull();

    // Legitimate deep-value ratios preserved
    expect(sanitizePriceToBook(0.35)).toBe(0.35);
    expect(sanitizePriceToBook(0.6)).toBe(0.6);
    expect(sanitizePriceToBook(1.6)).toBe(1.6);
    // Borderline 0.10 with coherent low ROE/PE (0.4 / 0.10 = 4 <= 10) preserved
    expect(sanitizePriceToBook(0.1, 10, 0.04)).toBe(0.1);
  });

  it('prevents a single BRK-B-like 0.0012 P/B outlier from poisoning harmonic weighted_pb to 0.0x', () => {
    const holdings: HoldingForFundamentals[] = [
      ...Array.from({ length: 19 }, () => ({
        weight_pct: 5,
        latest_price: 100,
        sector: 'Technology',
        fundamentals: {
          trailing_pe: 25,
          forward_pe: null,
          price_to_book: 6.0,
          roe: 0.24,
          dividend_yield: 0.01,
          revenue_growth_yoy: 0.15,
          earnings_growth_yoy: 0.2,
          debt_to_equity: 0.2,
          insiders_pct: 0.1,
          institutions_pct: 0.7,
          avg_daily_volume: 1_000_000,
          market_cap: 1e11,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      })),
      {
        weight_pct: 5,
        latest_price: 450,
        sector: 'Financial Services',
        fundamentals: {
          trailing_pe: 20,
          forward_pe: null,
          price_to_book: 0.0012, // Yahoo dual-class corruption
          roe: 0.12,
          dividend_yield: 0,
          revenue_growth_yoy: 0.08,
          earnings_growth_yoy: 0.1,
          debt_to_equity: null,
          insiders_pct: 0.15,
          institutions_pct: 0.4,
          avg_daily_volume: 3_000_000,
          market_cap: 1e12,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
    ];

    const summary = computePortfolioFundamentals(holdings, 'US');
    expect(summary.weighted_pb).toBeCloseTo(6.0, 6);
    expect(summary.pb_coverage).toEqual({ covered: 19, total: 20 });
  });
});
