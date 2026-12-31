import { eq } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it, vi } from 'vitest';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { dailyPrices, syncLogs } from '@/db/schema';
import {
  INCREMENTAL_SYNC_OVERLAP_DAYS,
  fetchChartWithRetry,
  getLastCompletedTradingDateIso,
  getLatestFinalizedNseDateIso,
  hasBenchmarkJumpContamination,
  isNseIntradayNow,
  rebackfillBenchmarkPrices,
  syncIncrementalPrices,
  toNseSymbol,
  toYfTicker,
  verifyAndFetchLatestEod,
  type YahooChartClient,
} from './yahoo';

function makeChartResult(
  symbol: string,
  bars: Array<{ date: string; adjclose: number }>,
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
      regularMarketPrice: bars[bars.length - 1]?.adjclose ?? 100,
      priceHint: 2,
      currentTradingPeriod: {
        pre: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
        regular: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
        post: { timezone: 'IST', start: new Date(), end: new Date(), gmtoffset: 19800 },
      },
      dataGranularity: '1d',
      range: '1mo',
      validRanges: ['1d', '1mo', '1y'],
    },
    quotes: bars.map((b) => ({
      date: new Date(`${b.date}T03:45:00Z`),
      open: b.adjclose,
      high: b.adjclose,
      low: b.adjclose,
      close: b.adjclose,
      adjclose: b.adjclose,
      volume: 100000,
    })),
  };
}

describe('Yahoo Finance v3 Market Data', () => {
  it('normalizes NSE tickers and preserves benchmark symbols', () => {
    expect(toYfTicker('reliance')).toBe('RELIANCE.NS');
    expect(toYfTicker('TCS.NS')).toBe('TCS.NS');
    expect(toYfTicker('^CRSLDX')).toBe('^CRSLDX');
    expect(toNseSymbol('CDSL.NS')).toBe('CDSL');
  });

  it('verifies tickers in batches of 15, extracts companyName, retries transient errors, and flags failed symbols', async () => {
    let failOnce = true;
    const mockChart = vi.fn(async (symbol: string) => {
      if (symbol === 'BADTICKER.NS') {
        throw new Error('Symbol not found');
      }
      if (symbol === 'TCS.NS' && failOnce) {
        failOnce = false;
        throw new Error('Transient 429');
      }
      return makeChartResult(
        symbol,
        [
          { date: '2026-12-10', adjclose: 1000 },
          { date: '2026-12-11', adjclose: 1025.5 },
        ],
        symbol === 'TCS.NS' ? 'Tata Consultancy Services Limited' : undefined
      );
    });

    const client: YahooChartClient = { chart: mockChart };
    const tickers = [
      ...Array.from({ length: 16 }, (_, i) => `STK${i}.NS`),
      'TCS.NS',
      'BADTICKER.NS',
    ];

    const res = await verifyAndFetchLatestEod(tickers, {
      client,
      todayIso: '2026-12-12',
      batchDelayMs: 0,
      retryDelayMs: 0,
    });

    expect(res.verified.get('TCS.NS')?.adjClose).toBe(1025.5);
    expect(res.verified.get('TCS.NS')?.tradeDate).toBe('2026-12-11');
    expect(res.verified.get('TCS.NS')?.companyName).toBe(
      'Tata Consultancy Services Limited'
    );
    expect(res.verified.size).toBe(17);
    expect(res.failed).toEqual(['BADTICKER.NS']);
    expect(res.failures.get('BADTICKER.NS')?.reasonCode).toBe('NOT_FOUND');
  });

  it('rejects tickers whose latest bar is >5 calendar days older than ^CRSLDX as STALE_OR_DELISTED while accepting fresh tickers', async () => {
    const client: YahooChartClient = {
      chart: async (symbol) => {
        if (symbol === '^CRSLDX') {
          return makeChartResult(symbol, [{ date: '2026-12-15', adjclose: 24500 }], 'Nifty 500');
        }
        if (symbol === 'JBCHEPHARM.NS') {
          return makeChartResult(
            symbol,
            [{ date: '2026-12-09', adjclose: 1620 }],
            'J B Chemicals'
          );
        }
        if (symbol === 'TORNTPHARM.NS') {
          return makeChartResult(
            symbol,
            [{ date: '2026-12-15', adjclose: 3420 }],
            'Torrent Pharmaceuticals'
          );
        }
        if (symbol === 'EMPTY21D.NS') {
          return makeChartResult(symbol, []);
        }
        throw Object.assign(new Error('Network timeout'), { name: 'TimeoutError' });
      },
    };

    const res = await verifyAndFetchLatestEod(
      ['JBCHEPHARM.NS', 'TORNTPHARM.NS', 'EMPTY21D.NS', 'FLAKY.NS', '^CRSLDX'],
      {
        client,
        todayIso: '2026-12-15',
        batchDelayMs: 0,
        retryDelayMs: 0,
      }
    );

    expect(res.verified.has('TORNTPHARM.NS')).toBe(true);
    expect(res.verified.has('JBCHEPHARM.NS')).toBe(false);
    expect(res.verified.has('EMPTY21D.NS')).toBe(false);
    expect(res.failures.get('JBCHEPHARM.NS')).toMatchObject({
      reasonCode: 'STALE_OR_DELISTED',
      reason:
        'No active NSE trading in the last 5 days (likely delisted, merged, or renamed).',
    });
    expect(res.failures.get('EMPTY21D.NS')?.reasonCode).toBe('STALE_OR_DELISTED');
    expect(res.failures.get('FLAKY.NS')?.reasonCode).toBe('FETCH_ERROR');
  });

  it('fetches prices incrementally from latest cached trade_date in Postgres and logs sync_logs', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    await db.insert(dailyPrices).values({
      yf_ticker: 'RELIANCE.NS',
      trade_date: '2026-12-08',
      adj_close: '1300.0000',
    });

    const observedPeriod1 = new Map<string, string>();
    const mockClient: YahooChartClient = {
      chart: async (symbol, opts) => {
        observedPeriod1.set(symbol, String(opts.period1));
        if (symbol === 'RELIANCE.NS') {
          return makeChartResult(symbol, [
            { date: '2026-12-08', adjclose: 1305.25 },
            { date: '2026-12-09', adjclose: 1312 },
            { date: '2026-12-10', adjclose: 1320 },
          ]);
        }
        return makeChartResult(symbol, [
          { date: '2026-12-09', adjclose: 4100 },
          { date: '2026-12-10', adjclose: 4150 },
        ]);
      },
    };

    const syncRes = await syncIncrementalPrices(
      db,
      ['RELIANCE.NS', 'TCS.NS'],
      {
        client: mockClient,
        todayIso: '2026-12-11',
        batchDelayMs: 0,
        retryDelayMs: 0,
      }
    );

    expect(INCREMENTAL_SYNC_OVERLAP_DAYS).toBeGreaterThanOrEqual(4);
    expect(observedPeriod1.get('RELIANCE.NS')).toBe('2026-12-04');
    expect(observedPeriod1.get('TCS.NS')).toBe('2025-10-07');
    expect(syncRes.tickersSucceeded).toBe(2);
    expect(syncRes.tickersFailed).toEqual([]);
    expect(syncRes.rowsUpserted).toBe(5);
    expect(syncRes.latestTradeDate).toBe('2026-12-10');

    // Verify overlap re-fetch overwrites provisional adj_close via onConflictDoUpdate
    const [updatedRel] = await db
      .select()
      .from(dailyPrices)
      .where(eq(dailyPrices.yf_ticker, 'RELIANCE.NS'));
    expect(Number(updatedRel.adj_close)).toBeCloseTo(1305.25, 4);

    const logs = await db.select().from(syncLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].status).toBe('SUCCESS');

    await client.close();
  }, 15_000);

  it('detects synthetic-vs-real benchmark jump contamination and atomically rebackfills clean history', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    await db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: '2026-11-20', adj_close: '30966.5900' },
      { yf_ticker: '^CRSLDX', trade_date: '2026-11-23', adj_close: '23748.1504' },
      { yf_ticker: 'TCS.NS', trade_date: '2026-11-23', adj_close: '4100.0000' },
    ]);

    expect(await hasBenchmarkJumpContamination(db, '^CRSLDX', 12)).toBe(true);

    const mockYahoo: YahooChartClient = {
      chart: async (symbol) =>
        makeChartResult(symbol, [
          { date: '2026-11-20', adjclose: 23680.1 },
          { date: '2026-11-23', adjclose: 23748.15 },
          { date: '2026-12-14', adjclose: 24223.1 },
        ]),
    };

    const res = await rebackfillBenchmarkPrices(db, '^CRSLDX', 430, {
      client: mockYahoo,
      todayIso: '2026-12-14',
      retryDelayMs: 0,
    });

    expect(res.rowsInserted).toBe(3);
    expect(res.latestTradeDate).toBe('2026-12-14');
    expect(await hasBenchmarkJumpContamination(db, '^CRSLDX', 12)).toBe(false);

    // Ensure non-benchmark stock prices remain untouched
    const tcsRows = await db
      .select()
      .from(dailyPrices)
      .where(eq(dailyPrices.yf_ticker, 'TCS.NS'));
    expect(tcsRows).toHaveLength(1);

    await client.close();
  }, 15_000);

  it('recovers meta.regularMarketPrice when Yahoo emits a null quote row for regularMarketTime', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    const mockYahoo: YahooChartClient = {
      chart: async () => {
        const res = makeChartResult('^CRSLDX', [
          { date: '2026-12-11', adjclose: 24227.25 },
        ]);
        res.meta.regularMarketPrice = 24223.1;
        res.meta.regularMarketTime = new Date('2026-12-14T10:11:20Z');
        res.quotes.push({
          date: new Date('2026-12-14T03:45:00Z'),
          open: null,
          high: null,
          low: null,
          close: null,
          adjclose: null,
          volume: null,
        } as unknown as ChartResultArray['quotes'][number]);
        return res;
      },
    };

    const res = await rebackfillBenchmarkPrices(db, '^CRSLDX', 30, {
      client: mockYahoo,
      todayIso: '2026-12-15',
      retryDelayMs: 0,
    });

    expect(res.rowsInserted).toBe(2);
    expect(res.latestTradeDate).toBe('2026-12-14');
    await client.close();
  }, 15_000);

  it('fails fast in 1 attempt on NOT_FOUND/404 while retrying transient 429 and 500 errors', async () => {
    const notFoundChart = vi.fn(async () => {
      throw Object.assign(new Error('Quote not found'), { status: 404 });
    });
    await expect(
      fetchChartWithRetry('MISSING.NS', '2026-12-01', '2026-12-15', {
        client: { chart: notFoundChart },
        maxRetries: 3,
        retryDelayMs: 0,
      })
    ).rejects.toThrow(/not found/i);
    expect(notFoundChart).toHaveBeenCalledTimes(1);

    let flakyCalls = 0;
    const flakyChart = vi.fn(async () => {
      flakyCalls++;
      if (flakyCalls === 1) {
        throw Object.assign(new Error('Too Many Requests'), { status: 429 });
      }
      if (flakyCalls === 2) {
        throw Object.assign(new Error('Internal Server Error'), { status: 500 });
      }
      return makeChartResult('TCS.NS', [{ date: '2026-12-14', adjclose: 4100 }]);
    });
    const ok = await fetchChartWithRetry('TCS.NS', '2026-12-01', '2026-12-15', {
      client: { chart: flakyChart },
      maxRetries: 3,
      retryDelayMs: 0,
    });
    expect(flakyChart).toHaveBeenCalledTimes(3);
    expect(ok.bars[0].adjClose).toBe(4100);
  });

  it('excludes today incomplete intraday bar during NSE market hours (before 15:30 IST) when prior settled bar exists', async () => {
    // 2026-12-15 (Tue) 06:00 UTC = 11:30 IST (market open)
    const intradayNow = new Date('2026-12-15T06:00:00Z');
    expect(isNseIntradayNow(intradayNow)).toBe(true);
    expect(getLastCompletedTradingDateIso('2026-12-15', intradayNow)).toBe(
      '2026-12-14'
    );

    const mockYahoo: YahooChartClient = {
      chart: async (symbol) =>
        makeChartResult(symbol, [
          { date: '2026-12-14', adjclose: 4100 },
          { date: '2026-12-15', adjclose: 4125 },
        ]),
    };

    const intradayRes = await fetchChartWithRetry(
      'TCS.NS',
      '2026-12-01',
      '2026-12-16',
      {
        client: mockYahoo,
        excludeIntraday: true,
        todayIso: '2026-12-15',
        now: intradayNow,
      }
    );
    expect(intradayRes.bars).toHaveLength(1);
    expect(intradayRes.bars[0].tradeDate).toBe('2026-12-14');

    // 2026-12-15 (Tue) 10:15 UTC = 15:45 IST (market closed)
    const postCloseNow = new Date('2026-12-15T10:15:00Z');
    expect(isNseIntradayNow(postCloseNow)).toBe(false);
    expect(getLastCompletedTradingDateIso('2026-12-15', postCloseNow)).toBe(
      '2026-12-15'
    );
  });

  it('enforces the 16:00 IST finalized EOD cutoff and strips intraday/future bars in chart normalization', async () => {
    // 2026-12-31 11:21 IST = 05:51 UTC -> must exclude 2026-12-31
    const morningIst = new Date('2026-12-31T05:51:00Z');
    expect(getLatestFinalizedNseDateIso(morningIst)).toBe('2026-12-30');

    // 2026-12-31 15:59 IST = 10:29 UTC -> still < 16:00 IST
    const preCutoffIst = new Date('2026-12-31T10:29:00Z');
    expect(getLatestFinalizedNseDateIso(preCutoffIst)).toBe('2026-12-30');

    // 2026-12-31 16:05 IST = 10:35 UTC -> finalized EOD allowed
    const postCutoffIst = new Date('2026-12-31T10:35:00Z');
    expect(getLatestFinalizedNseDateIso(postCutoffIst)).toBe('2026-12-31');

    const mockYahoo: YahooChartClient = {
      chart: async (symbol) => {
        const res = makeChartResult(symbol, [
          { date: '2026-12-30', adjclose: 1000 },
          { date: '2026-12-31', adjclose: 1006 },
          { date: '2027-01-01', adjclose: 1015 },
        ]);
        res.meta.regularMarketTime = new Date('2026-12-31T05:51:00Z');
        res.meta.regularMarketPrice = 1006;
        return res;
      },
    };

    const morningRes = await fetchChartWithRetry(
      'INFY.NS',
      '2026-12-20',
      '2027-01-02',
      {
        client: mockYahoo,
        excludeIntraday: false, // Hard 16:00 IST cutoff applies even if caller omits excludeIntraday
        todayIso: '2026-12-31',
        now: morningIst,
      }
    );
    expect(morningRes.bars.map((b) => b.tradeDate)).toEqual(['2026-12-30']);

    const eveningRes = await fetchChartWithRetry(
      'INFY.NS',
      '2026-12-20',
      '2027-01-02',
      {
        client: mockYahoo,
        excludeIntraday: false,
        todayIso: '2026-12-31',
        now: postCutoffIst,
      }
    );
    expect(eveningRes.bars.map((b) => b.tradeDate)).toEqual([
      '2026-12-30',
      '2026-12-31',
    ]);

    // Even if Yahoo returns ONLY an intraday bar before 16:00 IST, normalization strips it
    const onlyIntradayMock: YahooChartClient = {
      chart: async (symbol) =>
        makeChartResult(symbol, [{ date: '2026-12-31', adjclose: 1006 }]),
    };
    const onlyIntradayRes = await fetchChartWithRetry(
      'INFY.NS',
      '2026-12-20',
      '2027-01-02',
      {
        client: onlyIntradayMock,
        excludeIntraday: true,
        todayIso: '2026-12-31',
        now: morningIst,
      }
    );
    expect(onlyIntradayRes.bars).toEqual([]);
  });
});
