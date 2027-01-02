import { describe, expect, it } from 'vitest';
import {
  FUNDAMENTALS_TTL_MS,
  fetchYahooTickerFundamentals,
  normalizeQuoteSummaryFundamentals,
  type YahooFundamentalsClient,
} from './fundamentals';

describe('Yahoo quoteSummary fundamentals normalization', () => {
  it('converts debtToEquity percentage to x ratio, discards negative P/E, preserves nulls, and clamps ownership', () => {
    const normalized = normalizeQuoteSummaryFundamentals('WELCORP.NS', 'IN', {
      summaryDetail: {
        trailingPE: -14.2,
        forwardPE: 18.5,
        dividendYield: 0.012,
        averageVolume: 1_250_000,
        marketCap: 150_000_000_000,
      },
      defaultKeyStatistics: {
        priceToBook: 4.3,
        heldPercentInsiders: 0.42,
        heldPercentInstitutions: 0.31,
      },
      financialData: {
        returnOnEquity: 0.218,
        revenueGrowth: 0.165,
        earningsGrowth: -0.05,
        debtToEquity: 45.2,
      },
      majorHoldersBreakdown: {
        insidersPercentHeld: 1.15,
        institutionsPercentHeld: -0.04,
      },
      price: {
        averageDailyVolume10Day: 900_000,
        marketCap: 140_000_000_000,
      },
    });

    expect(normalized).toEqual({
      yf_ticker: 'WELCORP.NS',
      market: 'IN',
      trailing_pe: null,
      forward_pe: 18.5,
      price_to_book: 4.3,
      roe: 0.218,
      dividend_yield: 0.012,
      revenue_growth_yoy: 0.165,
      earnings_growth_yoy: -0.05,
      debt_to_equity: 0.452,
      insiders_pct: 1,
      institutions_pct: 0,
      avg_daily_volume: 1_250_000,
      market_cap: 150_000_000_000,
    });
  });

  it('never coerces missing, NaN, or Infinity values to 0 and guards percentage dividendYield', () => {
    const normalized = normalizeQuoteSummaryFundamentals('NVDA', 'US', {
      summaryDetail: {
        trailingPE: Number.NaN,
        forwardPE: 0,
        dividendYield: 2.5,
      },
      defaultKeyStatistics: {
        priceToBook: Number.POSITIVE_INFINITY,
        heldPercentInsiders: 0.04,
      },
      financialData: {
        debtToEquity: -12,
      },
      price: {
        averageDailyVolume10Day: 45_000_000,
        marketCap: 3_200_000_000_000,
      },
    });

    expect(normalized.trailing_pe).toBeNull();
    expect(normalized.forward_pe).toBeNull();
    expect(normalized.price_to_book).toBeNull();
    expect(normalized.roe).toBeNull();
    expect(normalized.dividend_yield).toBeCloseTo(0.025, 6);
    expect(normalized.revenue_growth_yoy).toBeNull();
    expect(normalized.earnings_growth_yoy).toBeNull();
    expect(normalized.debt_to_equity).toBeNull();
    expect(normalized.insiders_pct).toBeCloseTo(0.04, 6);
    expect(normalized.institutions_pct).toBeNull();
    expect(normalized.avg_daily_volume).toBe(45_000_000);
    expect(normalized.market_cap).toBe(3_200_000_000_000);

    // Extreme corrupted dividend yield > 100 rejected
    expect(
      normalizeQuoteSummaryFundamentals('BAD.NS', 'IN', {
        summaryDetail: { dividendYield: 250 },
      }).dividend_yield
    ).toBeNull();

    // Dual-class corrupt P/B (BRK-B ~0.0012x) rejected at ingest time
    expect(
      normalizeQuoteSummaryFundamentals('BRK-B', 'US', {
        summaryDetail: { trailingPE: 20 },
        defaultKeyStatistics: { priceToBook: 0.0012 },
        financialData: { returnOnEquity: 0.12 },
      }).price_to_book
    ).toBeNull();

    // Missing payload stays all null
    const empty = normalizeQuoteSummaryFundamentals('EMPTY.NS', 'IN', {});
    expect(empty.trailing_pe).toBeNull();
    expect(empty.roe).toBeNull();
    expect(empty.debt_to_equity).toBeNull();
    expect(empty.insiders_pct).toBeNull();
    expect(empty.institutions_pct).toBeNull();
    expect(empty.avg_daily_volume).toBeNull();
    expect(empty.market_cap).toBeNull();
  });

  it('requests the 5 required quoteSummary modules with AbortSignal timeout and exposes 7-day TTL', async () => {
    expect(FUNDAMENTALS_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);

    let receivedSymbol = '';
    let receivedModules: string[] = [];
    const mockClient: YahooFundamentalsClient = {
      async quoteSummary(symbol, queryOptions, moduleOptions) {
        receivedSymbol = symbol;
        receivedModules = [...queryOptions.modules];
        expect(moduleOptions?.fetchOptions?.signal).toBeDefined();
        return {
          summaryDetail: { trailingPE: 22.5 },
          financialData: { debtToEquity: 0 },
        };
      },
    };

    const res = await fetchYahooTickerFundamentals('TCS', 'IN', {
      client: mockClient,
      timeoutMs: 5_000,
    });
    expect(receivedSymbol).toBe('TCS.NS');
    expect(receivedModules).toEqual([
      'summaryDetail',
      'defaultKeyStatistics',
      'financialData',
      'majorHoldersBreakdown',
      'price',
    ]);
    expect(res.trailing_pe).toBe(22.5);
    expect(res.debt_to_equity).toBe(0);
  });
});
