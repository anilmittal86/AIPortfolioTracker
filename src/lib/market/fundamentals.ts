import { inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import YahooFinance from 'yahoo-finance2';
import * as schema from '@/db/schema';
import { tickerFundamentals } from '@/db/schema';
import { toYfTicker } from '@/lib/market-data/yahoo';
import type { MarketCode } from '@/lib/markets/registry';
import { sanitizePriceToBook } from '@/lib/portfolios/fundamentals';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const FUNDAMENTALS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const FUNDAMENTALS_MODULES = [
  'summaryDetail',
  'defaultKeyStatistics',
  'financialData',
  'majorHoldersBreakdown',
  'price',
] as const;

export interface YahooFundamentalsQuoteSummary {
  summaryDetail?: {
    trailingPE?: number;
    forwardPE?: number;
    dividendYield?: number;
    averageVolume?: number;
    averageDailyVolume10Day?: number;
    marketCap?: number;
  };
  defaultKeyStatistics?: {
    priceToBook?: number;
    heldPercentInsiders?: number;
    heldPercentInstitutions?: number;
  };
  financialData?: {
    returnOnEquity?: number;
    revenueGrowth?: number;
    earningsGrowth?: number;
    debtToEquity?: number;
  };
  majorHoldersBreakdown?: {
    insidersPercentHeld?: number;
    institutionsPercentHeld?: number;
  };
  price?: {
    averageDailyVolume10Day?: number;
    marketCap?: number;
  };
}

export interface YahooFundamentalsClient {
  quoteSummary(
    symbol: string,
    queryOptions: { modules: typeof FUNDAMENTALS_MODULES | string[] },
    moduleOptions?: { fetchOptions?: RequestInit }
  ): Promise<YahooFundamentalsQuoteSummary>;
}

export interface NormalizedTickerFundamentals {
  yf_ticker: string;
  market: MarketCode;
  trailing_pe: number | null;
  forward_pe: number | null;
  price_to_book: number | null;
  roe: number | null;
  dividend_yield: number | null;
  revenue_growth_yoy: number | null;
  earnings_growth_yoy: number | null;
  debt_to_equity: number | null;
  insiders_pct: number | null;
  institutions_pct: number | null;
  avg_daily_volume: number | null;
  market_cap: number | null;
}

export interface RefreshStaleFundamentalsResult {
  requested: number;
  skippedFresh: number;
  updated: number;
  failedSymbols: string[];
}

let sharedFundamentalsClient: YahooFundamentalsClient | null = null;

export function getYahooFundamentalsClient(): YahooFundamentalsClient {
  if (!sharedFundamentalsClient) {
    const yf = new YahooFinance({
      suppressNotices: ['yahooSurvey'],
    });
    sharedFundamentalsClient = {
      quoteSummary: (symbol, queryOptions, moduleOptions) =>
        yf.quoteSummary(
          symbol,
          queryOptions as never,
          moduleOptions as never
        ) as unknown as Promise<YahooFundamentalsQuoteSummary>,
    };
  }
  return sharedFundamentalsClient;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveOrNull(value: unknown): number | null {
  const v = finiteOrNull(value);
  return v !== null && v > 0 ? v : null;
}

function normalizeDividendYield(raw: unknown): number | null {
  const v = finiteOrNull(raw);
  if (v === null || v < 0) return null;
  if (v > 1) {
    return v <= 100 ? v / 100 : null;
  }
  return v;
}

function normalizeDebtToEquity(raw: unknown): number | null {
  const v = finiteOrNull(raw);
  if (v === null || v < 0) return null;
  return v / 100;
}

function clampedUnitIntervalOrNull(value: unknown): number | null {
  const v = finiteOrNull(value);
  if (v === null) return null;
  return Math.min(1, Math.max(0, v));
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeQuoteSummaryFundamentals(
  yfTicker: string,
  market: MarketCode,
  summary: YahooFundamentalsQuoteSummary | null | undefined
): NormalizedTickerFundamentals {
  const sd = summary?.summaryDetail;
  const ks = summary?.defaultKeyStatistics;
  const fd = summary?.financialData;
  const mh = summary?.majorHoldersBreakdown;
  const pr = summary?.price;

  const trailingPe = positiveOrNull(sd?.trailingPE);
  const roe = finiteOrNull(fd?.returnOnEquity);

  return {
    yf_ticker: yfTicker,
    market,
    trailing_pe: trailingPe,
    forward_pe: positiveOrNull(sd?.forwardPE),
    price_to_book: sanitizePriceToBook(
      finiteOrNull(ks?.priceToBook),
      trailingPe,
      roe
    ),
    roe,
    dividend_yield: normalizeDividendYield(sd?.dividendYield),
    revenue_growth_yoy: finiteOrNull(fd?.revenueGrowth),
    earnings_growth_yoy: finiteOrNull(fd?.earningsGrowth),
    debt_to_equity: normalizeDebtToEquity(fd?.debtToEquity),
    insiders_pct: clampedUnitIntervalOrNull(
      finiteOrNull(mh?.insidersPercentHeld) ??
        finiteOrNull(ks?.heldPercentInsiders)
    ),
    institutions_pct: clampedUnitIntervalOrNull(
      finiteOrNull(mh?.institutionsPercentHeld) ??
        finiteOrNull(ks?.heldPercentInstitutions)
    ),
    avg_daily_volume:
      positiveOrNull(sd?.averageVolume) ??
      positiveOrNull(pr?.averageDailyVolume10Day) ??
      positiveOrNull(sd?.averageDailyVolume10Day),
    market_cap: positiveOrNull(sd?.marketCap) ?? positiveOrNull(pr?.marketCap),
  };
}

export async function fetchYahooTickerFundamentals(
  yfTicker: string,
  market: MarketCode,
  options?: {
    client?: YahooFundamentalsClient;
    timeoutMs?: number;
  }
): Promise<NormalizedTickerFundamentals> {
  const client = options?.client ?? getYahooFundamentalsClient();
  const timeoutMs = options?.timeoutMs ?? 8_000;
  const normalizedTicker = toYfTicker(yfTicker, market);
  if (!normalizedTicker || normalizedTicker.startsWith('^')) {
    throw new Error(`Invalid ticker for fundamentals lookup: ${yfTicker}`);
  }

  const summary = await client.quoteSummary(
    normalizedTicker,
    { modules: [...FUNDAMENTALS_MODULES] },
    { fetchOptions: { signal: AbortSignal.timeout(timeoutMs) } }
  );

  return normalizeQuoteSummaryFundamentals(normalizedTicker, market, summary);
}

export async function refreshStaleFundamentals(
  db: AnyPgDb,
  tickers: Array<{ yfTicker: string; market: MarketCode }>,
  options?: {
    force?: boolean;
    concurrency?: number;
    maxBatch?: number;
    timeoutMs?: number;
    chunkDelayMs?: number;
    now?: Date;
    client?: YahooFundamentalsClient;
  }
): Promise<RefreshStaleFundamentalsResult> {
  const now = options?.now ?? new Date();
  const force = Boolean(options?.force);
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 3));
  const chunkDelayMs = options?.chunkDelayMs ?? 200;
  const timeoutMs = options?.timeoutMs ?? 8_000;
  const client = options?.client ?? getYahooFundamentalsClient();

  const deduped = new Map<string, MarketCode>();
  for (const item of tickers) {
    const yf = toYfTicker(item.yfTicker, item.market);
    if (!yf || yf.startsWith('^')) continue;
    if (!deduped.has(yf)) {
      deduped.set(yf, item.market);
    }
  }

  const allKeys = Array.from(deduped.keys());
  if (allKeys.length === 0) {
    return { requested: 0, skippedFresh: 0, updated: 0, failedSymbols: [] };
  }

  const existingRows = await db
    .select({
      yf_ticker: tickerFundamentals.yf_ticker,
      fetched_at: tickerFundamentals.fetched_at,
    })
    .from(tickerFundamentals)
    .where(inArray(tickerFundamentals.yf_ticker, allKeys));

  const fetchedAtMap = new Map(
    existingRows.map((row) => [row.yf_ticker, row.fetched_at])
  );

  const staleEntries: Array<{
    yfTicker: string;
    market: MarketCode;
    fetchedAtMs: number;
  }> = [];
  let skippedFresh = 0;

  for (const [yfTicker, market] of deduped.entries()) {
    const fetchedAt = fetchedAtMap.get(yfTicker);
    if (
      !force &&
      fetchedAt &&
      now.getTime() - fetchedAt.getTime() < FUNDAMENTALS_TTL_MS
    ) {
      skippedFresh++;
      continue;
    }
    staleEntries.push({
      yfTicker,
      market,
      fetchedAtMs: fetchedAt ? fetchedAt.getTime() : 0,
    });
  }

  // Prioritize never-fetched tickers first, then oldest cached rows.
  staleEntries.sort((a, b) => a.fetchedAtMs - b.fetchedAtMs);

  const batch =
    typeof options?.maxBatch === 'number' && options.maxBatch > 0
      ? staleEntries.slice(0, options.maxBatch)
      : staleEntries;

  if (batch.length === 0) {
    return {
      requested: 0,
      skippedFresh,
      updated: 0,
      failedSymbols: [],
    };
  }

  const failedSymbols: string[] = [];
  const rowsToUpsert: NormalizedTickerFundamentals[] = [];

  for (let i = 0; i < batch.length; i += concurrency) {
    const chunk = batch.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      chunk.map((item) =>
        fetchYahooTickerFundamentals(item.yfTicker, item.market, {
          client,
          timeoutMs,
        })
      )
    );

    settled.forEach((res, idx) => {
      const target = chunk[idx];
      if (res.status === 'fulfilled') {
        rowsToUpsert.push(res.value);
      } else {
        failedSymbols.push(target.yfTicker);
      }
    });

    if (i + concurrency < batch.length && chunkDelayMs > 0) {
      await sleep(chunkDelayMs);
    }
  }

  if (rowsToUpsert.length > 0) {
    for (let i = 0; i < rowsToUpsert.length; i += 200) {
      const chunk = rowsToUpsert.slice(i, i + 200);
      await db
        .insert(tickerFundamentals)
        .values(
          chunk.map((r) => ({
            yf_ticker: r.yf_ticker,
            market: r.market,
            trailing_pe: r.trailing_pe,
            forward_pe: r.forward_pe,
            price_to_book: r.price_to_book,
            roe: r.roe,
            dividend_yield: r.dividend_yield,
            revenue_growth_yoy: r.revenue_growth_yoy,
            earnings_growth_yoy: r.earnings_growth_yoy,
            debt_to_equity: r.debt_to_equity,
            insiders_pct: r.insiders_pct,
            institutions_pct: r.institutions_pct,
            avg_daily_volume: r.avg_daily_volume,
            market_cap: r.market_cap,
            fetched_at: now,
          }))
        )
        .onConflictDoUpdate({
          target: tickerFundamentals.yf_ticker,
          set: {
            market: sql`excluded.market`,
            trailing_pe: sql`excluded.trailing_pe`,
            forward_pe: sql`excluded.forward_pe`,
            price_to_book: sql`excluded.price_to_book`,
            roe: sql`excluded.roe`,
            dividend_yield: sql`excluded.dividend_yield`,
            revenue_growth_yoy: sql`excluded.revenue_growth_yoy`,
            earnings_growth_yoy: sql`excluded.earnings_growth_yoy`,
            debt_to_equity: sql`excluded.debt_to_equity`,
            insiders_pct: sql`excluded.insiders_pct`,
            institutions_pct: sql`excluded.institutions_pct`,
            avg_daily_volume: sql`excluded.avg_daily_volume`,
            market_cap: sql`excluded.market_cap`,
            fetched_at: sql`excluded.fetched_at`,
          },
        });
    }
  }

  return {
    requested: batch.length,
    skippedFresh,
    updated: rowsToUpsert.length,
    failedSymbols: failedSymbols.sort(),
  };
}
