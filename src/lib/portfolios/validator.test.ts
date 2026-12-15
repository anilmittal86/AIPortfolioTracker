import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { nseSymbols, syncLogs } from '@/db/schema';
import type { YahooChartClient } from '@/lib/market-data/yahoo';
import {
  cachePreviewMarketData,
  deletePortfolioBySlug,
  getPortfolioDetail,
  listAdminPortfolios,
  listPortfoliosSummary,
  lockValidatedPortfolio,
  prepareLockPreviewFromSnapshot,
  refreshAllPortfoliosAndPrices,
  renamePortfolioBySlug,
} from './service';
import { validatePortfolioCandidate } from './validator';

function makeBars(
  symbol: string,
  entries: Array<[string, number]>,
  longName?: string
): ChartResultArray {
  return {
    meta: {
      currency: 'INR',
      symbol,
      exchangeName: 'NSI',
      instrumentType: 'EQUITY',
      longName,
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
  it('validates directly via Yahoo Finance without blocking unseeded symbols, auto-normalizes dropped weights, locks T0, caches names, and refreshes NAV', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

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
              : [['2026-12-10', 1500]],
            'Central Depository Services (India) Limited'
          );
        }
        if (symbol === 'NEWIPO.NS') {
          return makeBars(
            symbol,
            priceDay2
              ? [
                  ['2026-12-10', 1300],
                  ['2026-12-11', 1365],
                ]
              : [['2026-12-10', 1300]],
            'New NSE Listing Limited'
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
              : [['2026-12-10', 22000]],
            'Nifty 500'
          );
        }
        throw new Error(`Unknown ${symbol}`);
      },
    };

    const preview = await validatePortfolioCandidate(
      db,
      {
        title: 'Direct Yahoo Validation Mix',
        prompt_text: 'Find quality growth stocks.',
        model_id: 'gemini-4-neon',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'api_web_search',
        holdings: [
          { symbol: 'CDSL', weight_pct: 60, rationale: 'Core depository' },
          { symbol: 'NEWIPO', weight_pct: 20, rationale: 'Unseeded valid .NS listing' },
          { symbol: 'HALLUCINATED', weight_pct: 20, rationale: 'Invalid symbol' },
        ],
      },
      { yahooClient: mockYahoo, todayIso: '2026-12-10', batchDelayMs: 0, retryDelayMs: 0 }
    );

    expect(preview.rejected_symbols).toHaveLength(1);
    expect(preview.rejected_symbols[0].symbol).toBe('HALLUCINATED');
    expect(preview.auto_normalized).toBe(true);
    expect(preview.can_lock).toBe(true);
    expect(preview.weight_validation.sumPct).toBe(100);
    expect(preview.valid_holdings[0].weight_pct).toBe(75);
    expect(preview.valid_holdings[1].weight_pct).toBe(25);
    expect(preview.valid_holdings[1].company_name).toBe(
      'New NSE Listing Limited'
    );

    const locked = await lockValidatedPortfolio(db, preview);
    expect(locked.holdings_count).toBe(2);
    expect(locked.t0_price_date).toBe('2026-12-10');

    // Verify NEWIPO was cached in nse_symbols on lock
    const [cachedNewIpo] = await db
      .select()
      .from(nseSymbols)
      .where(eq(nseSymbols.symbol, 'NEWIPO'));
    expect(cachedNewIpo?.company_name).toBe('New NSE Listing Limited');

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
    // 75% * +10% (CDSL) + 25% * +5% (NEWIPO) = +8.75%
    expect(detail!.metrics.return_itd).toBeCloseTo(8.75, 2);
    // Nifty 500 (^CRSLDX) moved +1.00%
    expect(detail!.metrics.benchmark_itd).toBeCloseTo(1.0, 2);

    const listRes = await listPortfoliosSummary(db);
    expect(listRes.portfolios).toHaveLength(1);
    expect(listRes.latest_eod_date).toBe('2026-12-11');

    const deleted = await deletePortfolioBySlug(db, locked.slug);
    expect(deleted).toBe(true);
    expect(await getPortfolioDetail(db, locked.slug)).toBeNull();

    await client.close();
  });

  it('caches preview bars, locks transactionally without re-fetching Yahoo, and lists admin portfolios cleanly', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    const previewYahoo: YahooChartClient = {
      chart: async (symbol) => {
        if (symbol === 'TCS.NS') {
          return makeBars(symbol, [['2026-12-11', 4100]], 'Tata Consultancy Services');
        }
        if (symbol === 'INFY.NS') {
          return makeBars(symbol, [['2026-12-11', 1900]], 'Infosys Limited');
        }
        if (symbol === '^CRSLDX') {
          return makeBars(symbol, [['2026-12-11', 24000]], 'Nifty 500');
        }
        throw new Error(`Unexpected symbol ${symbol}`);
      },
    };

    const preview = await validatePortfolioCandidate(
      db,
      {
        title: 'Cached Snapshot Lock Portfolio',
        prompt_text: 'Pick 2 large-cap IT compounders.',
        model_id: 'gemini-2.5-pro',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'api_web_search',
        holdings: [
          { symbol: 'TCS', weight_pct: 50, rationale: 'IT leader' },
          { symbol: 'INFY', weight_pct: 50, rationale: 'Digital transformation' },
        ],
      },
      { yahooClient: previewYahoo, todayIso: '2026-12-11', batchDelayMs: 0, retryDelayMs: 0 }
    );

    expect(preview.benchmark_entry_price).toBe(24000);
    await cachePreviewMarketData(db, preview);

    // Ensure lock step makes ZERO Yahoo Finance calls when preview cache exists
    const failingYahooChart = vi.fn(async () => {
      throw new Error('Should not call Yahoo Finance when preview is cached');
    });
    const lockPreview = await prepareLockPreviewFromSnapshot(
      db,
      {
        title: preview.title,
        prompt_text: preview.prompt_text,
        model_id: preview.model_id,
        model_provider: preview.model_provider,
        web_search_enabled: preview.web_search_enabled,
        generation_mode: preview.generation_mode,
        t0_price_date: preview.t0_price_date,
        benchmark_symbol: preview.benchmark_symbol,
        benchmark_entry_price: preview.benchmark_entry_price,
        rejected_symbols: preview.rejected_symbols,
        holdings: preview.valid_holdings.map((h) => ({
          symbol: h.symbol,
          yf_ticker: h.yf_ticker,
          company_name: h.company_name,
          weight_pct: h.weight_pct,
          entry_price: h.entry_price,
          units: h.units,
          rationale: h.rationale,
        })),
      },
      { yahooClient: { chart: failingYahooChart } }
    );

    expect(failingYahooChart).not.toHaveBeenCalled();
    expect(lockPreview.can_lock).toBe(true);
    expect(lockPreview.valid_holdings).toHaveLength(2);

    const locked = await lockValidatedPortfolio(db, lockPreview);
    expect(locked.holdings_count).toBe(2);

    const syncTimestamp = new Date('2026-12-11T12:00:00Z');
    await db.insert(syncLogs).values({
      started_at: syncTimestamp,
      finished_at: syncTimestamp,
      tickers_requested: 3,
      tickers_failed_json: [],
      status: 'SUCCESS',
    });

    const adminRes = await listAdminPortfolios(db);
    expect(adminRes.last_sync_at).toBe(syncTimestamp.toISOString());
    expect(adminRes.portfolios).toHaveLength(1);
    expect(adminRes.portfolios[0]).toMatchObject({
      slug: locked.slug,
      title: 'Cached Snapshot Lock Portfolio',
      model_id: 'gemini-2.5-pro',
      stocks_count: 2,
      is_demo_seed: false,
    });

    // Safe rename updates ONLY title while keeping prompt_text, t0_price_date, and holdings intact
    const renamed = await renamePortfolioBySlug(
      db,
      locked.slug,
      'Nifty IT Compounders · Live Track'
    );
    expect(renamed?.title).toBe('Nifty IT Compounders · Live Track');
    const afterRename = await getPortfolioDetail(db, locked.slug);
    expect(afterRename?.portfolio.title).toBe(
      'Nifty IT Compounders · Live Track'
    );
    expect(afterRename?.portfolio.prompt_text).toBe(
      'Pick 2 large-cap IT compounders.'
    );
    expect(afterRename?.portfolio.t0_price_date).toBe('2026-12-11');
    expect(afterRename?.holdings).toHaveLength(2);
    expect(afterRename?.holdings.map((h) => h.symbol).sort()).toEqual([
      'INFY',
      'TCS',
    ]);

    await client.close();
  });
});
