import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { dailyPrices, nseSymbols, syncLogs } from '@/db/schema';
import type { YahooChartClient } from '@/lib/market-data/yahoo';
import { applyManualTickerSubstitution } from './preview-helpers';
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
import {
  validatePortfolioCandidate,
  verifySingleTicker,
} from './validator';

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

    // Newly locked group defaults to 'hidden', yet daily EOD sync still updates its NAV.
    expect(await getPortfolioDetail(db, locked.slug)).toBeNull();
    expect((await listPortfoliosSummary(db)).portfolios).toHaveLength(0);

    const detail = await getPortfolioDetail(db, locked.slug, {
      includeHidden: true,
    });
    expect(detail).not.toBeNull();
    expect(detail!.is_hidden_view).toBe(true);
    // 75% * +10% (CDSL) + 25% * +5% (NEWIPO) = +8.75%
    expect(detail!.metrics.return_itd).toBeCloseTo(8.75, 2);
    // Nifty 500 (^CRSLDX) moved +1.00%
    expect(detail!.metrics.benchmark_itd).toBeCloseTo(1.0, 2);

    const listRes = await listPortfoliosSummary(db, { includeHidden: true });
    expect(listRes.portfolios).toHaveLength(1);
    expect(listRes.latest_eod_date).toBe('2026-12-11');

    const deleted = await deletePortfolioBySlug(db, locked.slug);
    expect(deleted).toBe(true);
    expect(await getPortfolioDetail(db, locked.slug)).toBeNull();

    await client.close();
  }, 15_000);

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

    // Ensure lock step makes ZERO Yahoo Finance calls when preview cache is fresh,
    // and ALWAYS uses authoritative DB adj_close instead of client-supplied prices.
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
        benchmark_entry_price: 99999,
        rejected_symbols: preview.rejected_symbols,
        holdings: preview.valid_holdings.map((h) => ({
          symbol: h.symbol,
          yf_ticker: h.yf_ticker,
          company_name: h.company_name,
          weight_pct: h.weight_pct,
          entry_price: 1,
          units: 999999,
          rationale: h.rationale,
        })),
      },
      { yahooClient: { chart: failingYahooChart }, todayIso: '2026-12-11' }
    );

    expect(failingYahooChart).not.toHaveBeenCalled();
    expect(lockPreview.can_lock).toBe(true);
    expect(lockPreview.valid_holdings).toHaveLength(2);
    expect(lockPreview.benchmark_entry_price).toBe(24000);
    const tcsLocked = lockPreview.valid_holdings.find((h) => h.symbol === 'TCS');
    expect(tcsLocked?.entry_price).toBe(4100);
    expect(tcsLocked?.units).toBeCloseTo(500_000 / 4100, 4);

    // Stale snapshot (>5 calendar days older than todayIso) falls back to live Yahoo validation.
    const liveFallbackChart = vi.fn(async (symbol: string) => {
      if (symbol === 'TCS.NS') {
        return makeBars(symbol, [['2026-12-21', 4200]], 'Tata Consultancy Services');
      }
      if (symbol === 'INFY.NS') {
        return makeBars(symbol, [['2026-12-21', 2000]], 'Infosys Limited');
      }
      if (symbol === '^CRSLDX') {
        return makeBars(symbol, [['2026-12-21', 24500]], 'Nifty 500');
      }
      throw new Error(`Unexpected symbol ${symbol}`);
    });
    const staleFallbackPreview = await prepareLockPreviewFromSnapshot(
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
        benchmark_entry_price: 24000,
        holdings: preview.valid_holdings.map((h) => ({
          symbol: h.symbol,
          weight_pct: h.weight_pct,
          entry_price: h.entry_price,
          rationale: h.rationale,
        })),
      },
      { yahooClient: { chart: liveFallbackChart }, todayIso: '2026-12-21' }
    );
    expect(liveFallbackChart).toHaveBeenCalled();
    expect(staleFallbackPreview.t0_price_date).toBe('2026-12-21');
    expect(
      staleFallbackPreview.valid_holdings.find((h) => h.symbol === 'TCS')
        ?.entry_price
    ).toBe(4200);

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
    const afterRename = await getPortfolioDetail(db, locked.slug, {
      includeHidden: true,
    });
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

  it('rejects >5d stale tickers as STALE_OR_DELISTED, flags <80% survival warning, verifies single substitute, and re-normalizes weights to 100%', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    const mockYahoo: YahooChartClient = {
      chart: async (symbol) => {
        if (symbol === '^CRSLDX') {
          return makeBars(symbol, [['2026-12-15', 24500]], 'Nifty 500');
        }
        if (symbol === 'JBCHEPHARM.NS') {
          // 6 calendar days older than 2026-12-15 -> STALE_OR_DELISTED
          return makeBars(symbol, [['2026-12-09', 1620]], 'JB Chemicals');
        }
        if (symbol === 'TORNTPHARM.NS') {
          return makeBars(symbol, [['2026-12-15', 3400]], 'Torrent Pharmaceuticals');
        }
        if (symbol === 'CIPLA.NS') {
          return makeBars(symbol, [['2026-12-15', 1520]], 'Cipla Limited');
        }
        if (symbol === 'SUNPHARMA.NS') {
          return makeBars(symbol, [['2026-12-14', 1820]], 'Sun Pharmaceutical');
        }
        if (symbol === 'UNKNOWNFAKE.NS') {
          throw Object.assign(new Error('Not Found'), { status: 404 });
        }
        throw new Error(`Unexpected symbol ${symbol}`);
      },
    };

    // 4 candidates submitted, 2 fail (JBCHEPHARM stale + UNKNOWNFAKE not found) -> 2/4 = 50% (<80%)
    const preview = await validatePortfolioCandidate(
      db,
      {
        title: '4 Healthcare Picks',
        prompt_text: 'Pick 4 healthcare leaders.',
        model_id: 'gemini-4-hydrogen',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'api_web_search',
        holdings: [
          { symbol: 'CIPLA', weight_pct: 25, rationale: 'Core pharma' },
          { symbol: 'SUNPHARMA', weight_pct: 25, rationale: 'Specialty pharma' },
          { symbol: 'JBCHEPHARM', weight_pct: 25, rationale: 'Delisted pick' },
          { symbol: 'UNKNOWNFAKE', weight_pct: 25, rationale: 'Hallucinated pick' },
        ],
      },
      { yahooClient: mockYahoo, todayIso: '2026-12-15', batchDelayMs: 0, retryDelayMs: 0 }
    );

    expect(preview.requested_count).toBe(4);
    expect(preview.valid_holdings).toHaveLength(2);
    expect(preview.rejected_symbols).toHaveLength(2);
    expect(preview.rejected_symbols[0]).toMatchObject({
      symbol: 'JBCHEPHARM',
      reason_code: 'STALE_OR_DELISTED',
      reason:
        'No active NSE trading in the last 5 days (likely delisted, merged, or renamed).',
    });
    expect(preview.rejected_symbols[1]).toMatchObject({
      symbol: 'UNKNOWNFAKE',
      reason_code: 'NOT_FOUND',
      reason: 'Ticker not found on Yahoo Finance (.NS).',
    });
    expect(preview.stale_warning).not.toBeNull();
    expect(preview.max_weight_pct).toBe(50);
    expect(preview.weight_validation.sumPct).toBe(100);

    // Reject stale single-ticker check
    const staleSingle = await verifySingleTicker(
      db,
      { symbol: 'JBCHEPHARM', benchmark_date: '2026-12-15' },
      { yahooClient: mockYahoo, todayIso: '2026-12-15', retryDelayMs: 0 }
    );
    expect(staleSingle.ok).toBe(false);
    if (!staleSingle.ok) {
      expect(staleSingle.reason_code).toBe('STALE_OR_DELISTED');
    }

    // Verify valid substitute TORNTPHARM on ^CRSLDX EOD date
    const validSingle = await verifySingleTicker(
      db,
      { symbol: 'torntpharm', benchmark_date: '2026-12-15' },
      { yahooClient: mockYahoo, todayIso: '2026-12-15', retryDelayMs: 0 }
    );
    expect(validSingle.ok).toBe(true);
    if (!validSingle.ok) throw new Error('Expected TORNTPHARM to verify cleanly');

    // Substitute TORNTPHARM for JBCHEPHARM -> 3 valid out of 4 -> 75% (still < 80% until 4th filled, weights sum to 100%)
    const substituted = applyManualTickerSubstitution(preview, 'JBCHEPHARM', {
      symbol: validSingle.symbol,
      yf_ticker: validSingle.yf_ticker,
      company_name: validSingle.company_name,
      entry_price: validSingle.entry_price,
      price_date: validSingle.price_date,
    });

    expect(substituted.valid_holdings).toHaveLength(3);
    expect(substituted.rejected_symbols).toHaveLength(1);
    expect(substituted.weight_validation.valid).toBe(true);
    expect(substituted.weight_validation.sumPct).toBe(100);
    expect(substituted.max_weight_pct).toBeCloseTo(33.3334, 2);

    await client.close();
  });

  it('deduplicates available_models case-insensitively while filtering all mixed-case portfolio rows', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    await db.insert(schema.portfolios).values([
      {
        slug: 'neon-lower',
        title: 'Neon Lowercase Portfolio',
        prompt_text: 'Select 2 stocks.',
        model_id: 'gemini-4-neon-high',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'manual_import',
        benchmark_symbol: '^CRSLDX',
        t0_price_date: '2026-12-14',
        initial_capital: '1000000.00',
        rejected_symbols_json: [],
        is_demo_seed: false,
      },
      {
        slug: 'neon-mixed-case',
        title: 'Neon Mixed Case Portfolio',
        prompt_text: 'Select 2 stocks.',
        model_id: 'gemini-4-neon-High',
        model_provider: 'google',
        web_search_enabled: true,
        generation_mode: 'manual_import',
        benchmark_symbol: '^CRSLDX',
        t0_price_date: '2026-12-17',
        initial_capital: '1000000.00',
        rejected_symbols_json: [],
        is_demo_seed: false,
      },
    ]);

    const summary = await listPortfoliosSummary(db);
    expect(summary.available_models).toEqual(['gemini-4-neon-high']);

    const filtered = await listPortfoliosSummary(db, {
      model: 'gemini-4-neon-high',
    });
    expect(filtered.portfolios).toHaveLength(2);

    await client.close();
  });

  it('reuses fresh DB daily_prices rows during preview validation and skips Yahoo calls for cached tickers', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    await db.insert(nseSymbols).values({
      symbol: 'TCS',
      yf_ticker: 'TCS.NS',
      company_name: 'Tata Consultancy Services Limited',
      is_active: true,
    });
    await db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: '2026-12-15', adj_close: '24500.0000' },
      { yf_ticker: 'TCS.NS', trade_date: '2026-12-15', adj_close: '4120.0000' },
    ]);

    const queriedSymbols: string[] = [];
    const mockYahoo: YahooChartClient = {
      chart: async (symbol) => {
        queriedSymbols.push(symbol);
        if (symbol === 'INFY.NS') {
          return makeBars(symbol, [['2026-12-15', 1915]], 'Infosys Limited');
        }
        throw new Error(`Unexpected Yahoo lookup for ${symbol}`);
      },
    };

    const progressEvents: Array<{ total: number; cachedCount: number }> = [];
    const preview = await validatePortfolioCandidate(
      db,
      {
        title: 'Mixed Cache IT Pair',
        prompt_text: 'Pick 2 IT leaders.',
        model_id: 'gemini-2.5-pro',
        model_provider: 'google',
        web_search_enabled: false,
        generation_mode: 'api_web_search',
        holdings: [
          { symbol: 'TCS', weight_pct: 50, rationale: 'Cached' },
          { symbol: 'INFY', weight_pct: 50, rationale: 'Uncached' },
        ],
      },
      {
        yahooClient: mockYahoo,
        todayIso: '2026-12-15',
        now: new Date('2026-12-15T11:00:00Z'), // 16:30 IST post-close
        batchDelayMs: 0,
        retryDelayMs: 0,
        onProgress: ({ total, cachedCount }) => {
          progressEvents.push({ total, cachedCount });
        },
      }
    );

    expect(queriedSymbols).toEqual(['INFY.NS']);
    expect(progressEvents).toEqual([{ total: 2, cachedCount: 1 }]);
    expect(preview.can_lock).toBe(true);
    expect(preview.t0_price_date).toBe('2026-12-15');
    expect(preview.valid_holdings.find((h) => h.symbol === 'TCS')?.entry_price).toBe(
      4120
    );
    expect(
      preview.valid_holdings.find((h) => h.symbol === 'INFY')?.entry_price
    ).toBe(1915);
    // Only the newly fetched INFY bars should be staged for upsert
    expect(preview.fetched_bars.every((b) => b.yfTicker === 'INFY.NS')).toBe(true);

    await client.close();
  });
});
