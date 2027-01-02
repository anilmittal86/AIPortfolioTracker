import { describe, expect, it } from 'vitest';
import {
  computeHoldingDailyTurnover,
  computePortfolioFundamentals,
  formatTurnover,
  type HoldingForFundamentals,
} from './fundamentals';

describe('portfolio fundamentals aggregator', () => {
  it('computes outlier-resistant weighted harmonic mean P/E and P/B using positive values only', () => {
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
        sector: 'Consumer Cyclical',
        fundamentals: {
          trailing_pe: 200,
          forward_pe: null,
          price_to_book: 20,
          roe: 0.1,
          dividend_yield: null,
          revenue_growth_yoy: 0.4,
          earnings_growth_yoy: 0.6,
          debt_to_equity: 0.5,
          insiders_pct: 0.4,
          institutions_pct: 0.2,
          avg_daily_volume: 200_000,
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
          roe: null,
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

    // Harmonic mean of 20 and 200 with equal weights = 2 / (1/20 + 1/200) = 36.3636...
    expect(res.weighted_pe).toBeCloseTo(2 / (1 / 20 + 1 / 200), 6);
    expect(res.pe_coverage).toEqual({ covered: 2, total: 3 });

    // Harmonic mean of 4 and 20 with equal weights = 2 / (1/4 + 1/20) = 6.6666...
    expect(res.weighted_pb).toBeCloseTo(2 / (1 / 4 + 1 / 20), 6);
    expect(res.pb_coverage).toEqual({ covered: 2, total: 3 });

    expect(res.weighted_roe).toBeCloseTo(0.175, 6);
    expect(res.roe_coverage).toEqual({ covered: 2, total: 3 });

    // Holding 2 has market_cap > 0 (0% div yield), Holding 3 has null market_cap (excluded)
    expect(res.weighted_dividend_yield).toBeCloseTo(0.005, 6);
    expect(res.dividend_yield_coverage).toEqual({ covered: 2, total: 3 });

    expect(res.weighted_insiders_pct).toBeCloseTo(0.45, 6);
    expect(res.weighted_institutions_pct).toBeCloseTo(0.25, 6);
    expect(res.weighted_public_pct).toBeCloseTo(0.3, 6);
    expect(res.ownership_coverage).toEqual({ covered: 2, total: 3 });
    expect(res.as_of).toBe('2027-01-02T00:00:00.000Z');
  });

  it('computes weighted median growth, excludes Financial Services from D/E, and calculates IN vs US turnover', () => {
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
          debt_to_equity: 4.8, // must be excluded for Financial Services
          insiders_pct: 0.25,
          institutions_pct: 0.55,
          avg_daily_volume: 20_000, // 20,000 * 1,000 = ₹2 Cr (< ₹5 Cr illiquid)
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
          avg_daily_volume: 200_000, // ₹10 Cr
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
          roe: 0.3,
          dividend_yield: 0.02,
          revenue_growth_yoy: 0.08,
          earnings_growth_yoy: 0.05,
          debt_to_equity: 0.6,
          insiders_pct: 0.4,
          institutions_pct: 0.4,
          avg_daily_volume: 500_000, // ₹10 Cr
          market_cap: 3e11,
          fetched_at: '2027-01-02T00:00:00.000Z',
        },
      },
    ];

    const inSummary = computePortfolioFundamentals(holdings, 'IN');
    // Weighted median of (0.08 @ 15, 0.12 @ 60, 0.24 @ 25) -> 0.12
    expect(inSummary.median_revenue_growth_yoy).toBeCloseTo(0.12, 6);
    // Weighted median of (0.05 @ 15, 0.14 @ 60, 0.35 @ 25) -> 0.14
    expect(inSummary.median_earnings_growth_yoy).toBeCloseTo(0.14, 6);
    // Financial Services excluded -> D/E weighted median of (0.2 @ 25, 0.6 @ 15) -> 0.2
    expect(inSummary.median_debt_to_equity_ex_fin).toBeCloseTo(0.2, 6);
    expect(inSummary.de_coverage).toEqual({ covered: 2, total: 2 });
    expect(inSummary.financial_excluded_count).toBe(1);
    expect(inSummary.low_liquidity_count).toBe(1);
    expect(inSummary.low_liquidity_threshold).toBe(50_000_000);
    expect(formatTurnover(inSummary.median_daily_turnover, 'IN', { includePerDay: true })).toBe(
      '₹2.0 Cr/day'
    );

    // US threshold ($2M/day) and formatting
    const usTurnover = computeHoldingDailyTurnover(50_000, 100); // $5M
    expect(usTurnover).toBe(5_000_000);
    expect(formatTurnover(usTurnover, 'US', { includePerDay: true })).toBe(
      '$5.0M/day'
    );
    const usSummary = computePortfolioFundamentals(
      [
        {
          weight_pct: 100,
          latest_price: 100,
          sector: 'Technology',
          fundamentals: {
            trailing_pe: 25,
            forward_pe: null,
            price_to_book: 5,
            roe: 0.2,
            dividend_yield: 0,
            revenue_growth_yoy: 0.1,
            earnings_growth_yoy: 0.15,
            debt_to_equity: 0.3,
            insiders_pct: 0.1,
            institutions_pct: 0.7,
            avg_daily_volume: 10_000, // $1M (< $2M illiquid)
            market_cap: 1e10,
            fetched_at: '2027-01-02T00:00:00.000Z',
          },
        },
      ],
      'US'
    );
    expect(usSummary.low_liquidity_count).toBe(1);
    expect(usSummary.low_liquidity_threshold).toBe(2_000_000);
    expect(formatTurnover(usSummary.median_daily_turnover, 'US', { includePerDay: true })).toBe(
      '$1.0M/day'
    );
  });

  it('handles zero holdings and missing fundamentals cleanly without NaN', () => {
    const empty = computePortfolioFundamentals([], 'IN');
    expect(empty.weighted_pe).toBeNull();
    expect(empty.median_revenue_growth_yoy).toBeNull();
    expect(empty.median_debt_to_equity_ex_fin).toBeNull();
    expect(empty.weighted_public_pct).toBeNull();
    expect(empty.median_daily_turnover).toBeNull();
    expect(empty.covered_holdings_count).toBe(0);
    expect(empty.as_of).toBeNull();
  });
});
