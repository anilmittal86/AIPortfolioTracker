import { eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import YahooFinance from 'yahoo-finance2';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  syncLogs,
  type RejectionReasonCode,
} from '@/db/schema';
import {
  getMarketConfig,
  inferMarketFromYfTicker,
  type MarketCode,
} from '@/lib/markets/registry';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const YAHOO_BATCH_SIZE = 15;
export const YAHOO_REQUEST_TIMEOUT_MS = 10_000;
export const YAHOO_MAX_RETRIES = 3;
export const DEFAULT_HISTORY_LOOKBACK_DAYS = 430;
export const EOD_FRESHNESS_LOOKBACK_DAYS = 21;
export const EOD_STALE_GAP_DAYS = 5;
export const INCREMENTAL_SYNC_OVERLAP_DAYS = 4;

export const REJECTION_REASONS: Record<RejectionReasonCode, string> = {
  INVALID_FORMAT: 'Invalid NSE ticker symbol format.',
  DUPLICATE: 'Duplicate symbol in portfolio payload.',
  STALE_OR_DELISTED:
    'No active NSE trading in the last 5 days (likely delisted, merged, or renamed).',
  NOT_FOUND: 'Ticker not found on Yahoo Finance (.NS).',
  FETCH_ERROR: 'Temporary Yahoo Finance lookup error — click Retry.',
};

export interface TickerVerificationFailure {
  reasonCode: Extract<
    RejectionReasonCode,
    'STALE_OR_DELISTED' | 'NOT_FOUND' | 'FETCH_ERROR'
  >;
  reason: string;
}

export interface YahooChartClient {
  chart(
    symbol: string,
    queryOptions: {
      period1: Date | string | number;
      period2?: Date | string | number;
      interval?: '1d';
    },
    moduleOptions?: {
      fetchOptions?: RequestInit;
    }
  ): Promise<ChartResultArray>;
}

export interface PriceBar {
  yfTicker: string;
  tradeDate: string;
  adjClose: number;
}

export interface VerifiedTickerEod {
  yfTicker: string;
  symbol: string;
  companyName: string;
  tradeDate: string;
  adjClose: number;
  bars: PriceBar[];
}

export interface SyncPricesResult {
  syncLogId: number;
  tickersRequested: number;
  tickersSucceeded: number;
  tickersFailed: string[];
  rowsUpserted: number;
  latestTradeDate: string | null;
}

let sharedYahooClient: YahooChartClient | null = null;

export function getYahooClient(): YahooChartClient {
  if (!sharedYahooClient) {
    sharedYahooClient = new YahooFinance({
      suppressNotices: ['yahooSurvey'],
    }) as unknown as YahooChartClient;
  }
  return sharedYahooClient;
}

export function toYfTicker(
  symbolOrTicker: string,
  market: MarketCode = 'IN'
): string {
  const cleaned = symbolOrTicker.trim().toUpperCase();
  if (!cleaned) return '';
  if (cleaned.startsWith('^')) {
    return cleaned;
  }
  if (market === 'US') {
    return cleaned
      .replace(/\.(?:US|NS)$/i, '')
      .replace(/[./]/g, '-');
  }
  if (cleaned.endsWith('.BO')) {
    return cleaned;
  }
  return `${cleaned.replace(/\.NS$/i, '')}.NS`;
}

export function normalizeMarketTicker(
  symbolOrTicker: string,
  market: MarketCode = 'IN'
): string {
  const cleaned = symbolOrTicker.trim().toUpperCase();
  if (!cleaned) return '';
  if (cleaned.startsWith('^')) return cleaned;
  if (market === 'US') {
    return cleaned
      .replace(/\.(?:US|NS)$/i, '')
      .replace(/[./]/g, '-');
  }
  if (cleaned.endsWith('.NS') || cleaned.endsWith('.BO')) {
    return cleaned.slice(0, -3);
  }
  return cleaned;
}

export function toNseSymbol(symbolOrTicker: string): string {
  return normalizeMarketTicker(symbolOrTicker, 'IN');
}

export function formatDateInTimezone(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return d.toLocaleDateString('en-CA', { timeZone });
}

export function formatIstDate(d: Date): string {
  return formatDateInTimezone(d, 'Asia/Kolkata');
}

export function getLatestFinalizedDateIso(
  market: MarketCode = 'IN',
  now: Date = new Date()
): string {
  const config = getMarketConfig(market);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const todayLocal =
    year && month && day
      ? `${year}-${month}-${day}`
      : formatDateInTimezone(now, config.timezone);

  const nowMinutes = hour * 60 + minute;
  const cutoffMinutes = config.eodCutoffHour * 60 + config.eodCutoffMinute;
  if (nowMinutes >= cutoffMinutes) {
    return todayLocal;
  }
  return addCalendarDays(todayLocal, -1);
}

export function getLatestFinalizedNseDateIso(now: Date = new Date()): string {
  return getLatestFinalizedDateIso('IN', now);
}

export function isMarketIntradayNow(
  market: MarketCode = 'IN',
  now: Date = new Date()
): boolean {
  const config = getMarketConfig(market);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  if (weekday === 'Sat' || weekday === 'Sun') return false;

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const cutoffMinutes =
    market === 'US'
      ? config.eodCutoffHour * 60 + config.eodCutoffMinute
      : 15 * 60 + 30;
  return hour * 60 + minute < cutoffMinutes;
}

export function isNseIntradayNow(now: Date = new Date()): boolean {
  return isMarketIntradayNow('IN', now);
}

export function getLastCompletedTradingDateIso(
  todayIso: string,
  now: Date = new Date(),
  market: MarketCode = 'IN'
): string {
  const config = getMarketConfig(market);
  let cursor = todayIso.slice(0, 10);
  if (
    cursor === formatDateInTimezone(now, config.timezone) &&
    isMarketIntradayNow(market, now)
  ) {
    cursor = addCalendarDays(cursor, -1);
  }
  for (let i = 0; i < 7; i++) {
    const [y, m, d] = cursor.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow !== 0 && dow !== 6) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, -1);
  }
  return cursor;
}

function shouldExcludeIntradayBar(
  todayIso: string,
  excludeIntraday: boolean,
  now: Date,
  market: MarketCode = 'IN'
): boolean {
  const config = getMarketConfig(market);
  return (
    excludeIntraday &&
    todayIso === formatDateInTimezone(now, config.timezone) &&
    isMarketIntradayNow(market, now)
  );
}

function filterIntradayBars(
  bars: PriceBar[],
  todayIso: string,
  excludeIntraday: boolean,
  now: Date,
  market: MarketCode = 'IN'
): PriceBar[] {
  if (!shouldExcludeIntradayBar(todayIso, excludeIntraday, now, market)) {
    return bars;
  }
  if (bars.length <= 1) return bars;
  const settled = bars.filter((b) => b.tradeDate !== todayIso);
  return settled.length > 0 ? settled : bars;
}

function composeAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

function isAbortSignalError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError';
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function calendarDaysBetween(olderIso: string, newerIso: string): number {
  const [oy, om, od] = olderIso.slice(0, 10).split('-').map(Number);
  const [ny, nm, nd] = newerIso.slice(0, 10).split('-').map(Number);
  return Math.round(
    (Date.UTC(ny, nm - 1, nd) - Date.UTC(oy, om - 1, od)) / 86_400_000
  );
}

export function classifyYahooLookupError(
  err: unknown
): TickerVerificationFailure {
  const errObj =
    err && typeof err === 'object'
      ? (err as { name?: unknown; status?: unknown; code?: unknown; message?: unknown })
      : null;
  const status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
        ? errObj.code
        : null;
  const name = typeof errObj?.name === 'string' ? errObj.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');

  if (
    status === 429 ||
    (status !== null && status >= 500) ||
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    /\b(429|500|502|503|504|timed?\s*out|timeout|aborted|network|fetch failed|econn|enotfound|etimedout|socket)\b/i.test(
      msg
    )
  ) {
    return {
      reasonCode: 'FETCH_ERROR',
      reason: REJECTION_REASONS.FETCH_ERROR,
    };
  }

  if (
    /no eod bars available|\bdelisted\b|\bstale\b/i.test(msg) &&
    status !== 404 &&
    !/not found|symbol not found|quote not found/i.test(msg)
  ) {
    return {
      reasonCode: 'STALE_OR_DELISTED',
      reason: REJECTION_REASONS.STALE_OR_DELISTED,
    };
  }

  if (
    status === 404 ||
    /not found|no data found|quote not found|symbol not found|badrequest|invalid symbol|unknown/i.test(
      msg
    )
  ) {
    return {
      reasonCode: 'NOT_FOUND',
      reason: REJECTION_REASONS.NOT_FOUND,
    };
  }

  return {
    reasonCode: 'FETCH_ERROR',
    reason: REJECTION_REASONS.FETCH_ERROR,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}

export async function fetchChartWithRetry(
  yfTicker: string,
  period1: string,
  period2: string,
  options?: {
    client?: YahooChartClient;
    maxRetries?: number;
    retryDelayMs?: number;
    timeoutMs?: number;
    excludeIntraday?: boolean;
    todayIso?: string;
    signal?: AbortSignal;
    now?: Date;
    market?: MarketCode;
  }
): Promise<{ bars: PriceBar[]; companyName: string }> {
  const client = options?.client ?? getYahooClient();
  const maxRetries = options?.maxRetries ?? YAHOO_MAX_RETRIES;
  const retryDelayMs = options?.retryDelayMs ?? 500;
  const timeoutMs = options?.timeoutMs ?? YAHOO_REQUEST_TIMEOUT_MS;
  const now = options?.now ?? new Date();
  const market = options?.market ?? inferMarketFromYfTicker(yfTicker);
  const marketConfig = getMarketConfig(market);
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketConfig.timezone);
  const maxFinalizedDate = getLatestFinalizedDateIso(market, now);
  const excludeIntraday = options?.excludeIntraday ?? false;
  const skipTodayIntraday = shouldExcludeIntradayBar(
    todayIso,
    excludeIntraday,
    now,
    market
  );

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Yahoo Finance lookup aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    try {
      const result = await client.chart(
        yfTicker,
        { period1, period2, interval: '1d' },
        {
          fetchOptions: {
            signal: composeAbortSignal(timeoutMs, options?.signal),
          },
        }
      );

      const deduped = new Map<string, PriceBar>();
      const nullQuoteDates = new Set<string>();
      for (const q of result.quotes ?? []) {
        const quoteDate =
          q.date instanceof Date ? q.date : new Date(q.date as unknown as string);
        if (Number.isNaN(quoteDate.getTime())) continue;
        const tradeDate = formatDateInTimezone(quoteDate, marketConfig.timezone);
        if (tradeDate > maxFinalizedDate) {
          continue;
        }

        const px = q.adjclose ?? q.close;
        if (px === null || px === undefined || !Number.isFinite(px) || px <= 0) {
          nullQuoteDates.add(tradeDate);
          continue;
        }

        deduped.set(tradeDate, {
          yfTicker,
          tradeDate,
          adjClose: round4(px),
        });
      }

      const metaPx = result.meta?.regularMarketPrice;
      const metaTime = result.meta?.regularMarketTime;
      if (
        typeof metaPx === 'number' &&
        Number.isFinite(metaPx) &&
        metaPx > 0 &&
        metaTime
      ) {
        const metaDt =
          metaTime instanceof Date
            ? metaTime
            : new Date(metaTime as unknown as string);
        if (!Number.isNaN(metaDt.getTime())) {
          const metaDate = formatDateInTimezone(metaDt, marketConfig.timezone);
          const skipMetaForIntraday =
            skipTodayIntraday && metaDate === todayIso && deduped.size > 0;
          if (
            metaDate <= maxFinalizedDate &&
            !skipMetaForIntraday &&
            !deduped.has(metaDate) &&
            nullQuoteDates.has(metaDate)
          ) {
            deduped.set(metaDate, {
              yfTicker,
              tradeDate: metaDate,
              adjClose: round4(metaPx),
            });
          }
        }
      }

      const rawName =
        result.meta?.longName?.trim() ||
        result.meta?.shortName?.trim() ||
        normalizeMarketTicker(yfTicker, market);

      const sortedBars = Array.from(deduped.values()).sort((a, b) =>
        a.tradeDate.localeCompare(b.tradeDate)
      );

      return {
        bars: filterIntradayBars(sortedBars, todayIso, excludeIntraday, now, market),
        companyName: rawName,
      };
    } catch (err) {
      lastError = err;
      if (options?.signal?.aborted || isAbortSignalError(err)) {
        throw err;
      }
      // Fail fast on non-retryable lookup errors (NOT_FOUND / STALE_OR_DELISTED).
      const classified = classifyYahooLookupError(err);
      if (classified.reasonCode !== 'FETCH_ERROR') {
        throw err;
      }
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to fetch Yahoo chart for ${yfTicker}`);
}

export async function fetchChartBarsWithRetry(
  yfTicker: string,
  period1: string,
  period2: string,
  options?: {
    client?: YahooChartClient;
    maxRetries?: number;
    retryDelayMs?: number;
    timeoutMs?: number;
    excludeIntraday?: boolean;
    todayIso?: string;
    signal?: AbortSignal;
    now?: Date;
    market?: MarketCode;
  }
): Promise<PriceBar[]> {
  const { bars } = await fetchChartWithRetry(yfTicker, period1, period2, options);
  return bars;
}

export async function verifyAndFetchLatestEod(
  tickersOrSymbols: string[],
  options?: {
    client?: YahooChartClient;
    todayIso?: string;
    batchSize?: number;
    batchDelayMs?: number;
    retryDelayMs?: number;
    maxRetries?: number;
    timeoutMs?: number;
    excludeIntraday?: boolean;
    signal?: AbortSignal;
    now?: Date;
    benchmarkTicker?: string;
    benchmarkTradeDate?: string;
    maxStaleDays?: number;
    market?: MarketCode;
  }
): Promise<{
  verified: Map<string, VerifiedTickerEod>;
  failed: string[];
  failures: Map<string, TickerVerificationFailure>;
}> {
  const defaultMarket = options?.market ?? 'IN';
  const marketConfig = getMarketConfig(defaultMarket);
  const uniqueTickers = Array.from(
    new Set(
      tickersOrSymbols.map((t) =>
        options?.market ? toYfTicker(t, defaultMarket) : toYfTicker(t, inferMarketFromYfTicker(t))
      )
    )
  );
  const now = options?.now ?? new Date();
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketConfig.timezone);
  const period1 = addCalendarDays(todayIso, -EOD_FRESHNESS_LOOKBACK_DAYS);
  const period2 = addCalendarDays(todayIso, 1);
  const batchSize = options?.batchSize ?? YAHOO_BATCH_SIZE;
  const batchDelayMs = options?.batchDelayMs ?? 150;
  const maxRetries = options?.maxRetries ?? 2;
  const timeoutMs = options?.timeoutMs ?? 6_000;
  const excludeIntraday = options?.excludeIntraday ?? true;
  const benchmarkTicker = options?.benchmarkTicker ?? marketConfig.benchmarkSymbol;
  const maxStaleDays = options?.maxStaleDays ?? EOD_STALE_GAP_DAYS;

  const verified = new Map<string, VerifiedTickerEod>();
  const failed: string[] = [];
  const failures = new Map<string, TickerVerificationFailure>();

  for (let i = 0; i < uniqueTickers.length; i += batchSize) {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Ticker verification aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const batch = uniqueTickers.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map(async (yfTicker) => {
        const tickerMarket = options?.market ?? inferMarketFromYfTicker(yfTicker);
        const { bars, companyName } = await fetchChartWithRetry(
          yfTicker,
          period1,
          period2,
          {
            client: options?.client,
            retryDelayMs: options?.retryDelayMs,
            maxRetries,
            timeoutMs,
            excludeIntraday,
            todayIso,
            signal: options?.signal,
            now,
            market: tickerMarket,
          }
        );
        if (bars.length === 0) {
          throw new Error(`No EOD bars available for ${yfTicker}`);
        }
        const latest = bars[bars.length - 1];
        return {
          yfTicker,
          symbol: normalizeMarketTicker(yfTicker, tickerMarket),
          companyName,
          tradeDate: latest.tradeDate,
          adjClose: latest.adjClose,
          bars,
        };
      })
    );

    if (options?.signal?.aborted) {
      const abortErr = new Error('Ticker verification aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    settled.forEach((res, idx) => {
      const ticker = batch[idx];
      if (res.status === 'fulfilled') {
        verified.set(ticker, res.value);
      } else {
        failed.push(ticker);
        failures.set(ticker, classifyYahooLookupError(res.reason));
      }
    });

    if (i + batchSize < uniqueTickers.length && batchDelayMs > 0) {
      await sleep(batchDelayMs);
    }
  }

  const referenceBenchmarkDate =
    options?.benchmarkTradeDate?.slice(0, 10) ??
    verified.get(benchmarkTicker)?.tradeDate;

  if (referenceBenchmarkDate) {
    for (const [ticker, eod] of Array.from(verified.entries())) {
      if (ticker === benchmarkTicker || ticker.startsWith('^')) continue;
      const gapDays = calendarDaysBetween(
        eod.tradeDate,
        referenceBenchmarkDate
      );
      if (gapDays > maxStaleDays) {
        verified.delete(ticker);
        if (!failed.includes(ticker)) {
          failed.push(ticker);
        }
        failures.set(ticker, {
          reasonCode: 'STALE_OR_DELISTED',
          reason: REJECTION_REASONS.STALE_OR_DELISTED,
        });
      }
    }
  }

  return { verified, failed, failures };
}

export async function hasBenchmarkJumpContamination(
  db: AnyPgDb,
  ticker = '^CRSLDX',
  thresholdPct = 12
): Promise<boolean> {
  const rows = await db
    .select({
      trade_date: dailyPrices.trade_date,
      adj_close: dailyPrices.adj_close,
    })
    .from(dailyPrices)
    .where(eq(dailyPrices.yf_ticker, ticker))
    .orderBy(sql`${dailyPrices.trade_date} asc`);

  let prev: number | null = null;
  for (const row of rows) {
    const curr = Number(row.adj_close);
    if (!Number.isFinite(curr) || curr <= 0) continue;
    if (prev !== null && prev > 0) {
      const jumpPct = Math.abs(curr / prev - 1) * 100;
      if (jumpPct > thresholdPct) {
        return true;
      }
    }
    prev = curr;
  }
  return false;
}

export async function rebackfillBenchmarkPrices(
  db: AnyPgDb,
  ticker = '^CRSLDX',
  lookbackDays = DEFAULT_HISTORY_LOOKBACK_DAYS,
  options?: {
    client?: YahooChartClient;
    todayIso?: string;
    retryDelayMs?: number;
    now?: Date;
    market?: MarketCode;
  }
): Promise<{
  ticker: string;
  rowsInserted: number;
  latestTradeDate: string | null;
}> {
  const now = options?.now ?? new Date();
  const market = options?.market ?? inferMarketFromYfTicker(ticker);
  const marketConfig = getMarketConfig(market);
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketConfig.timezone);
  const period1 = addCalendarDays(todayIso, -lookbackDays);
  const period2 = addCalendarDays(todayIso, 1);

  const bars = await fetchChartBarsWithRetry(ticker, period1, period2, {
    client: options?.client,
    retryDelayMs: options?.retryDelayMs,
    todayIso,
    now,
    market,
  });
  if (bars.length === 0) {
    throw new Error(`Yahoo Finance returned 0 historical bars for ${ticker}`);
  }

  await db.transaction(async (tx) => {
    await tx.delete(dailyPrices).where(eq(dailyPrices.yf_ticker, ticker));
    for (let i = 0; i < bars.length; i += 1000) {
      const chunk = bars.slice(i, i + 1000);
      await tx.insert(dailyPrices).values(
        chunk.map((bar) => ({
          yf_ticker: bar.yfTicker,
          trade_date: bar.tradeDate,
          adj_close: bar.adjClose.toFixed(4),
        }))
      );
    }
  });

  return {
    ticker,
    rowsInserted: bars.length,
    latestTradeDate: bars[bars.length - 1]?.tradeDate ?? null,
  };
}

export async function syncIncrementalPrices(
  db: AnyPgDb,
  tickersOrSymbols: string[],
  options?: {
    client?: YahooChartClient;
    todayIso?: string;
    lookbackDays?: number;
    batchSize?: number;
    batchDelayMs?: number;
    retryDelayMs?: number;
    excludeIntraday?: boolean;
    now?: Date;
    market?: MarketCode;
  }
): Promise<SyncPricesResult> {
  const defaultMarket = options?.market ?? 'IN';
  const marketConfig = getMarketConfig(defaultMarket);
  const uniqueTickers = Array.from(
    new Set(
      tickersOrSymbols.map((t) =>
        options?.market
          ? toYfTicker(t, defaultMarket)
          : toYfTicker(t, inferMarketFromYfTicker(t))
      )
    )
  );
  const now = options?.now ?? new Date();
  const todayIso =
    options?.todayIso ?? formatDateInTimezone(now, marketConfig.timezone);
  const excludeIntraday = options?.excludeIntraday ?? true;
  const lookbackDays = options?.lookbackDays ?? DEFAULT_HISTORY_LOOKBACK_DAYS;
  const batchSize = options?.batchSize ?? YAHOO_BATCH_SIZE;
  const batchDelayMs = options?.batchDelayMs ?? 200;
  const period2 = addCalendarDays(todayIso, 1);

  const [logRow] = await db
    .insert(syncLogs)
    .values({
      tickers_requested: uniqueTickers.length,
      tickers_failed_json: [],
      status: 'RUNNING',
    })
    .returning({ id: syncLogs.id });

  const latestByTicker = new Map<string, string>();
  if (uniqueTickers.length > 0) {
    const cached = await db
      .select({
        yf_ticker: dailyPrices.yf_ticker,
        max_date: sql<string>`max(${dailyPrices.trade_date})`,
      })
      .from(dailyPrices)
      .where(inArray(dailyPrices.yf_ticker, uniqueTickers))
      .groupBy(dailyPrices.yf_ticker);

    for (const row of cached) {
      if (row.max_date) {
        latestByTicker.set(row.yf_ticker, String(row.max_date).slice(0, 10));
      }
    }
  }

  const allBars: PriceBar[] = [];
  const tickersFailed: string[] = [];
  let tickersSucceeded = 0;

  for (let i = 0; i < uniqueTickers.length; i += batchSize) {
    const batch = uniqueTickers.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map(async (yfTicker) => {
        const tickerMarket = options?.market ?? inferMarketFromYfTicker(yfTicker);
        const lastCached = latestByTicker.get(yfTicker);
        const period1 = lastCached
          ? addCalendarDays(lastCached, -INCREMENTAL_SYNC_OVERLAP_DAYS)
          : addCalendarDays(todayIso, -lookbackDays);

        const bars = await fetchChartBarsWithRetry(yfTicker, period1, period2, {
          client: options?.client,
          retryDelayMs: options?.retryDelayMs,
          maxRetries: YAHOO_MAX_RETRIES,
          timeoutMs: YAHOO_REQUEST_TIMEOUT_MS,
          excludeIntraday,
          todayIso,
          now,
          market: tickerMarket,
        });

        return lastCached ? bars.filter((b) => b.tradeDate >= period1) : bars;
      })
    );

    settled.forEach((res, idx) => {
      const ticker = batch[idx];
      if (res.status === 'fulfilled') {
        tickersSucceeded++;
        allBars.push(...res.value);
      } else {
        tickersFailed.push(ticker);
        const failure = classifyYahooLookupError(res.reason);
        const rawMsg =
          res.reason instanceof Error
            ? res.reason.message
            : String(res.reason ?? '');
        const sanitizedMsg = rawMsg
          .replace(/(?:AIza[0-9A-Za-z\-_]+|sk-[0-9A-Za-z\-_]+)/g, '[redacted]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
        console.warn(
          JSON.stringify({
            event: 'yahoo_sync_ticker_failed',
            ticker,
            reasonCode: failure.reasonCode,
            message: sanitizedMsg,
          })
        );
      }
    });

    if (i + batchSize < uniqueTickers.length && batchDelayMs > 0) {
      await sleep(batchDelayMs);
    }
  }

  let rowsUpserted = 0;
  let latestTradeDate: string | null = null;
  for (let i = 0; i < allBars.length; i += 1000) {
    const chunk = allBars.slice(i, i + 1000);
    await db
      .insert(dailyPrices)
      .values(
        chunk.map((bar) => ({
          yf_ticker: bar.yfTicker,
          trade_date: bar.tradeDate,
          adj_close: bar.adjClose.toFixed(4),
        }))
      )
      .onConflictDoUpdate({
        target: [dailyPrices.yf_ticker, dailyPrices.trade_date],
        set: { adj_close: sql`excluded.adj_close` },
      });
    rowsUpserted += chunk.length;
  }

  for (const bar of allBars) {
    if (!latestTradeDate || bar.tradeDate > latestTradeDate) {
      latestTradeDate = bar.tradeDate;
    }
  }

  const finalStatus =
    tickersFailed.length === 0
      ? 'SUCCESS'
      : tickersSucceeded > 0
        ? 'PARTIAL'
        : 'FAILED';

  await db
    .update(syncLogs)
    .set({
      finished_at: new Date(),
      tickers_failed_json: tickersFailed,
      status: finalStatus,
    })
    .where(eq(syncLogs.id, logRow.id));

  return {
    syncLogId: logRow.id,
    tickersRequested: uniqueTickers.length,
    tickersSucceeded,
    tickersFailed,
    rowsUpserted,
    latestTradeDate,
  };
}
