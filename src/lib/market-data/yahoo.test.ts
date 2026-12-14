import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it, vi } from 'vitest';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { dailyPrices, syncLogs } from '@/db/schema';
import {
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
            { date: '2026-12-08', adjclose: 1300 },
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

    expect(observedPeriod1.get('RELIANCE.NS')).toBe('2026-12-08');
    expect(observedPeriod1.get('TCS.NS')).toBe('2025-10-07');
    expect(syncRes.tickersSucceeded).toBe(2);
    expect(syncRes.tickersFailed).toEqual([]);
    expect(syncRes.rowsUpserted).toBe(5);
    expect(syncRes.latestTradeDate).toBe('2026-12-10');

    const logs = await db.select().from(syncLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].status).toBe('SUCCESS');

    await client.close();
  });
});
