import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { nseSymbols } from '@/db/schema';
import type { YahooChartClient } from '@/lib/market-data/yahoo';
import {
  deletePortfolioBySlug,
  getPortfolioDetail,
  listPortfoliosSummary,
  lockValidatedPortfolio,
  refreshAllPortfoliosAndPrices,
} from './service';
import { validatePortfolioCandidate } from './validator';

function makeBars(
  symbol: string,
  entries: Array<[string, number]>
): ChartResultArray {
  return {
    meta: {
      currency: 'INR',
      symbol,
      exchangeName: 'NSI',
      instrumentType: 'EQUITY',
      firstTradeDate: new Date('2020-01-01T03:45:00Z'),
      regularMarketTime: new Date('2026-12-11T10:00:00Z'),
      gmtoffset: 19800,
      timezone: 'IST',
      exchangeTimezoneName: 'Asia/Kolkata',
      regularMarketPrice: entries[entries.length - 1][1],
      priceHint: 2,
      currentTradingPeriod: {
        pre: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
        regular: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
        post: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
      },
      dataGranularity: '1d',
      range: '1mo',
      validRanges: ['1d', '1mo'],
    },
    quotes: entries.map(([date, px]) => ({
      date: new Date(`${date}T03:45:00Z`),
      open: px,
      high: px,
      low: px,
      close: px,
      adjclose: px,
      volume: 10000,
    })),
  };
}

describe('Portfolio Validator & Lifecycle Service', () => {
  it('audits hallucinated/out-of-universe tickers, enforces weight reconciliation, locks T0, refreshes NAV, and deletes cleanly', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    await db.insert(nseSymbols).values([
      {
        symbol: 'CDSL',
        yf_ticker: 'CDSL.NS',
        company_name: 'CDSL Ltd',
        isin: null,
        index_membership: ['NIFTY 500', 'NIFTY SMALLCAP 250'],
        sector: 'Financial Services',
        is_active: true,
      },
      {
        symbol: 'RELIANCE',
        yf_ticker: 'RELIANCE.NS',
        company_name: 'Reliance Industries Ltd',
        isin: null,
        index_membership: ['NIFTY 500', 'NIFTY 50', 'NIFTY 200'],
        sector: 'Energy',
        is_active: true,
      },
      {
        symbol: 'HDFCSML250.NS',
        yf_ticker: 'HDFCSML250.NS',
        company_name: 'Nifty Smallcap 250',
        isin: null,
        index_membership: ['BENCHMARK', 'NIFTY SMALLCAP 250'],
        sector: 'Benchmark',
        is_active: true,
      },
      {
        symbol: '^CRSLDX',
        yf_ticker: '^CRSLDX',
        company_name: 'Nifty 500',
        isin: null,
        index_membership: ['BENCHMARK', 'NIFTY 500'],
        sector: 'Benchmark',
        is_active: true,
      },
    ]);

    let priceDay2 = false;
    const mockYahoo: YahooChartClient = {
      chart: async (symbol) => {
        if (symbol === 'CDSL.NS') {
          return makeBars(
            symbol,
            priceDay2
              ? [
                  ['2026-12-10', 1500],
                  ['2026-12-11', 1650],
                ]
              : [['2026-12-10', 1500]]
          );
        }
        if (symbol === 'RELIANCE.NS') {
          return makeBars(
            symbol,
            priceDay2
              ? [
                  ['2026-12-10', 1300],
                  ['2026-12-11', 1365],
                ]
              : [['2026-12-10', 1300]]
          );
        }
        if (symbol === 'HDFCSML250.NS') {
          return makeBars(
            symbol,
            priceDay2
              ? [
                  ['2026-12-10', 170],
                  ['2026-12-11', 173.4],
                ]
              : [['2026-12-10', 170]]
          );
        }
        if (symbol === '^CRSLDX') {
          return makeBars(
            symbol,
            priceDay2
              ? [
                  ['2026-12-10', 22000],
                  ['2026-12-11', 22220],
                ]
              : [['2026-12-10', 22000]]
          );
        }
        throw new Error(`Unknown ${symbol}`);
      },
    };

    const candidate = {
      title: 'Smallcap Mix Audit',
      prompt_text: 'Find smallcap stocks.',
      model_id: 'gemini-4-neon',
      model_provider: 'google',
      web_search_enabled: true,
      generation_mode: 'api_web_search' as const,
      target_universe: 'NIFTY SMALLCAP 250',
      holdings: [
        { symbol: 'CDSL', weight_pct: 60, rationale: 'Core smallcap' },
        { symbol: 'RELIANCE', weight_pct: 20, rationale: 'Largecap slip' },
        { symbol: 'HALLUCINATED', weight_pct: 20, rationale: 'Fake stock' },
      ],
    };

    const strictPreview = await validatePortfolioCandidate(
      db,
      { ...candidate, reconcile_mode: 'strict' },
      { yahooClient: mockYahoo, todayIso: '2026-12-10', batchDelayMs: 0, retryDelayMs: 0 }
    );

    expect(strictPreview.rejected_symbols).toHaveLength(1);
    expect(strictPreview.rejected_symbols[0].symbol).toBe('HALLUCINATED');
    expect(strictPreview.out_of_universe_symbols).toHaveLength(1);
    expect(strictPreview.out_of_universe_symbols[0].symbol).toBe('RELIANCE');
    expect(strictPreview.raw_valid_weight_sum).toBe(80);
    expect(strictPreview.requires_reconciliation).toBe(true);
    expect(strictPreview.can_lock).toBe(false);

    const normalizedPreview = await validatePortfolioCandidate(
      db,
      { ...candidate, reconcile_mode: 'normalize' },
      { yahooClient: mockYahoo, todayIso: '2026-12-10', batchDelayMs: 0, retryDelayMs: 0 }
    );

    expect(normalizedPreview.can_lock).toBe(true);
    expect(normalizedPreview.weight_validation.sumPct).toBe(100);
    expect(normalizedPreview.valid_holdings[0].weight_pct).toBe(75);
    expect(normalizedPreview.valid_holdings[1].weight_pct).toBe(25);

    const locked = await lockValidatedPortfolio(db, normalizedPreview);
    expect(locked.holdings_count).toBe(2);
    expect(locked.t0_price_date).toBe('2026-12-10');

    // Advance prices to day 2 and run refreshAllPortfoliosAndPrices
    priceDay2 = true;
    const syncOut = await refreshAllPortfoliosAndPrices(db, {
      yahooClient: mockYahoo,
      todayIso: '2026-12-11',
      batchDelayMs: 0,
      retryDelayMs: 0,
    });
    expect(syncOut.portfoliosUpdated).toBe(1);

    const detail = await getPortfolioDetail(db, locked.slug);
    expect(detail).not.toBeNull();
    // 75% * +10% (CDSL 1500->1650) + 25% * +5% (RELIANCE 1300->1365) = +8.75%
    expect(detail!.metrics.return_itd).toBeCloseTo(8.75, 2);
    // Benchmark +2% (170->173.4) => Alpha = +6.75%
    expect(detail!.metrics.alpha).toBeCloseTo(6.75, 2);

    const listWithOverride = await listPortfoliosSummary(db, {
      benchmarkOverride: '^CRSLDX',
    });
    expect(listWithOverride.portfolios).toHaveLength(1);
    // ^CRSLDX +1% (22000->22220) => Alpha = +7.75%
    expect(listWithOverride.portfolios[0].metrics.alpha).toBeCloseTo(7.75, 2);

    const deleted = await deletePortfolioBySlug(db, locked.slug);
    expect(deleted).toBe(true);
    expect(await getPortfolioDetail(db, locked.slug)).toBeNull();

    await client.close();
  });
});
