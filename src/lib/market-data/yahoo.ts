import { eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import YahooFinance from 'yahoo-finance2';
import type { ChartResultArray } from 'yahoo-finance2/modules/chart';
import * as schema from '@/db/schema';
import { dailyPrices, nseSymbols, syncLogs } from '@/db/schema';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const YAHOO_BATCH_SIZE = 15;
export const YAHOO_REQUEST_TIMEOUT_MS = 10_000;
export const YAHOO_MAX_RETRIES = 3;
export const DEFAULT_HISTORY_LOOKBACK_DAYS = 430;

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

export interface ImportNseCsvResult {
  parsedRows: number;
  upsertedSymbols: number;
  skippedRows: number;
  targetIndex: string;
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

export function toYfTicker(symbolOrTicker: string): string {
  const cleaned = symbolOrTicker.trim().toUpperCase();
  if (
    cleaned.startsWith('^') ||
    cleaned.endsWith('.NS') ||
    cleaned.endsWith('.BO')
  ) {
    return cleaned;
  }
  return `${cleaned}.NS`;
}

export function toNseSymbol(symbolOrTicker: string): string {
  const cleaned = symbolOrTicker.trim().toUpperCase();
  if (cleaned.endsWith('.NS') || cleaned.endsWith('.BO')) {
    return cleaned.slice(0, -3);
  }
  return cleaned;
}

export function formatIstDate(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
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
  }
): Promise<PriceBar[]> {
  const client = options?.client ?? getYahooClient();
  const maxRetries = options?.maxRetries ?? YAHOO_MAX_RETRIES;
  const retryDelayMs = options?.retryDelayMs ?? 500;
  const timeoutMs = options?.timeoutMs ?? YAHOO_REQUEST_TIMEOUT_MS;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const result = await client.chart(
        yfTicker,
        { period1, period2, interval: '1d' },
        { fetchOptions: { signal: AbortSignal.timeout(timeoutMs) } }
      );

      const deduped = new Map<string, PriceBar>();
      for (const q of result.quotes ?? []) {
        const px = q.adjclose ?? q.close;
        if (px === null || px === undefined || !Number.isFinite(px) || px <= 0) {
          continue;
        }
        const quoteDate =
          q.date instanceof Date ? q.date : new Date(q.date as unknown as string);
        if (Number.isNaN(quoteDate.getTime())) continue;

        const tradeDate = formatIstDate(quoteDate);
        deduped.set(tradeDate, {
          yfTicker,
          tradeDate,
          adjClose: round4(px),
        });
      }

      return Array.from(deduped.values()).sort((a, b) =>
        a.tradeDate.localeCompare(b.tradeDate)
      );
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to fetch Yahoo chart for ${yfTicker}`);
}

export async function verifyAndFetchLatestEod(
  tickersOrSymbols: string[],
  options?: {
    client?: YahooChartClient;
    todayIso?: string;
    batchSize?: number;
    batchDelayMs?: number;
    retryDelayMs?: number;
  }
): Promise<{
  verified: Map<string, VerifiedTickerEod>;
  failed: string[];
}> {
  const uniqueTickers = Array.from(
    new Set(tickersOrSymbols.map((t) => toYfTicker(t)))
  );
  const todayIso = options?.todayIso ?? formatIstDate(new Date());
  const period1 = addCalendarDays(todayIso, -21);
  const period2 = addCalendarDays(todayIso, 1);
  const batchSize = options?.batchSize ?? YAHOO_BATCH_SIZE;
  const batchDelayMs = options?.batchDelayMs ?? 150;

  const verified = new Map<string, VerifiedTickerEod>();
  const failed: string[] = [];

  for (let i = 0; i < uniqueTickers.length; i += batchSize) {
    const batch = uniqueTickers.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map(async (yfTicker) => {
        const bars = await fetchChartBarsWithRetry(yfTicker, period1, period2, {
          client: options?.client,
          retryDelayMs: options?.retryDelayMs,
        });
        if (bars.length === 0) {
          throw new Error(`No EOD bars available for ${yfTicker}`);
        }
        const latest = bars[bars.length - 1];
        return {
          yfTicker,
          symbol: toNseSymbol(yfTicker),
          tradeDate: latest.tradeDate,
          adjClose: latest.adjClose,
          bars,
        };
      })
    );

    settled.forEach((res, idx) => {
      const ticker = batch[idx];
      if (res.status === 'fulfilled') {
        verified.set(ticker, res.value);
      } else {
        failed.push(ticker);
      }
    });

    if (i + batchSize < uniqueTickers.length && batchDelayMs > 0) {
      await sleep(batchDelayMs);
    }
  }

  return { verified, failed };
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
  }
): Promise<SyncPricesResult> {
  const uniqueTickers = Array.from(
    new Set(tickersOrSymbols.map((t) => toYfTicker(t)))
  );
  const todayIso = options?.todayIso ?? formatIstDate(new Date());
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
        const lastCached = latestByTicker.get(yfTicker);
        const period1 = lastCached
          ? addCalendarDays(lastCached, 0)
          : addCalendarDays(todayIso, -lookbackDays);

        const bars = await fetchChartBarsWithRetry(yfTicker, period1, period2, {
          client: options?.client,
          retryDelayMs: options?.retryDelayMs,
        });

        const freshBars = lastCached
          ? bars.filter((b) => b.tradeDate >= lastCached)
          : bars;
        return freshBars;
      })
    );

    settled.forEach((res, idx) => {
      const ticker = batch[idx];
      if (res.status === 'fulfilled') {
        tickersSucceeded++;
        allBars.push(...res.value);
      } else {
        tickersFailed.push(ticker);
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

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseNseConstituentCsv(
  csvText: string,
  targetIndexLabel: string
): Array<{
  symbol: string;
  yf_ticker: string;
  company_name: string;
  isin: string | null;
  sector: string;
  targetIndex: string;
}> {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const symbolIdx = headers.findIndex((h) => h === 'symbol' || h === 'ticker');
  const companyIdx = headers.findIndex(
    (h) => h === 'company name' || h === 'company' || h === 'name'
  );
  const sectorIdx = headers.findIndex(
    (h) => h === 'industry' || h === 'sector'
  );
  const isinIdx = headers.findIndex(
    (h) => h === 'isin code' || h === 'isin'
  );
  const seriesIdx = headers.findIndex((h) => h === 'series');

  if (symbolIdx === -1) {
    throw new Error(
      'Invalid NSE constituent CSV: missing required "Symbol" column.'
    );
  }

  const normalizedIndex = targetIndexLabel.trim().toUpperCase();
  const rows: Array<{
    symbol: string;
    yf_ticker: string;
    company_name: string;
    isin: string | null;
    sector: string;
    targetIndex: string;
  }> = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const rawSymbol = (cols[symbolIdx] ?? '').trim().toUpperCase();
    if (!rawSymbol || !/^[A-Z0-9&-]{1,24}$/.test(rawSymbol)) continue;

    const series = seriesIdx >= 0 ? (cols[seriesIdx] ?? '').trim().toUpperCase() : 'EQ';
    if (series && series !== 'EQ' && series !== 'BE' && series !== 'SM') {
      continue;
    }

    const companyName =
      companyIdx >= 0 && cols[companyIdx] ? cols[companyIdx].trim() : rawSymbol;
    const sector =
      sectorIdx >= 0 && cols[sectorIdx] ? cols[sectorIdx].trim() : 'Equities';
    const isin = isinIdx >= 0 && cols[isinIdx] ? cols[isinIdx].trim() : null;

    rows.push({
      symbol: rawSymbol,
      yf_ticker: toYfTicker(rawSymbol),
      company_name: companyName,
      isin,
      sector,
      targetIndex: normalizedIndex,
    });
  }

  return rows;
}

export async function importNseCsv(
  db: AnyPgDb,
  csvText: string,
  targetIndexLabel: string
): Promise<ImportNseCsvResult> {
  const parsed = parseNseConstituentCsv(csvText, targetIndexLabel);
  if (parsed.length === 0) {
    return {
      parsedRows: 0,
      upsertedSymbols: 0,
      skippedRows: 0,
      targetIndex: targetIndexLabel.trim().toUpperCase(),
    };
  }

  const symbolKeys = parsed.map((r) => r.symbol);
  const existing = await db
    .select({
      symbol: nseSymbols.symbol,
      index_membership: nseSymbols.index_membership,
    })
    .from(nseSymbols)
    .where(inArray(nseSymbols.symbol, symbolKeys));

  const existingIndicesMap = new Map<string, string[]>(
    existing.map((e) => [e.symbol, e.index_membership ?? []])
  );

  const mergedRows = parsed.map((row) => {
    const prev = existingIndicesMap.get(row.symbol) ?? [];
    const nextSet = new Set<string>(prev.map((x) => x.toUpperCase()));
    nextSet.add(row.targetIndex);
    // All Nifty 50 / Midcap 150 / Smallcap 250 / Nifty 200 constituents also belong to NIFTY 500
    if (
      row.targetIndex === 'NIFTY 50' ||
      row.targetIndex === 'NIFTY 200' ||
      row.targetIndex === 'NIFTY MIDCAP 150' ||
      row.targetIndex === 'NIFTY SMALLCAP 250'
    ) {
      nextSet.add('NIFTY 500');
    }

    return {
      symbol: row.symbol,
      yf_ticker: row.yf_ticker,
      company_name: row.company_name,
      isin: row.isin,
      index_membership: Array.from(nextSet),
      sector: row.sector,
      is_active: true,
    };
  });

  for (let i = 0; i < mergedRows.length; i += 250) {
    const chunk = mergedRows.slice(i, i + 250);
    await db
      .insert(nseSymbols)
      .values(chunk)
      .onConflictDoUpdate({
        target: nseSymbols.symbol,
        set: {
          yf_ticker: sql`excluded.yf_ticker`,
          company_name: sql`excluded.company_name`,
          isin: sql`COALESCE(excluded.isin, ${nseSymbols.isin})`,
          index_membership: sql`excluded.index_membership`,
          sector: sql`excluded.sector`,
          is_active: true,
        },
      });
  }

  return {
    parsedRows: parsed.length,
    upsertedSymbols: mergedRows.length,
    skippedRows: 0,
    targetIndex: targetIndexLabel.trim().toUpperCase(),
  };
}
