import ExcelJS from 'exceljs';
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import YahooFinance from 'yahoo-finance2';
import * as schema from '@/db/schema';
import {
  benchmarkSettings,
  portfolioHoldings,
  tickerMetadata,
  type AmfiCategory,
} from '@/db/schema';
import {
  DEFAULT_MARKET_CAP_SETTINGS,
  classifyMarketCap,
  classifySector,
  formatAmfiPeriodLabel,
  pickMostFrequentAmfiPeriod,
  type MarketCapSettings,
} from '@/lib/market-data/classification';
import { toNseSymbol, toYfTicker } from '@/lib/market-data/yahoo';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const MARKET_CAP_STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const PROFILE_STALE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
export const PROFILE_RETRY_EMPTY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for missing sector
export const DEFAULT_QUOTE_BATCH_SIZE = 25;
export const DEFAULT_PROFILE_CHUNK_SIZE = 3;
export const DEFAULT_PROFILE_DELAY_MS = 350;

export class AmfiUploadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmfiUploadValidationError';
  }
}

export interface YahooQuoteLike {
  symbol?: string;
  marketCap?: number;
  currency?: string;
}

export interface YahooAssetProfileLike {
  sector?: string;
  industry?: string;
}

export interface YahooMetadataClient {
  quote(
    symbols: string | string[],
    moduleOptions?: { fetchOptions?: RequestInit }
  ): Promise<YahooQuoteLike | YahooQuoteLike[]>;
  quoteSummary(
    symbol: string,
    queryOptions: { modules: ['assetProfile'] },
    moduleOptions?: { fetchOptions?: RequestInit }
  ): Promise<{ assetProfile?: YahooAssetProfileLike }>;
}

let sharedMetadataClient: YahooMetadataClient | null = null;

export function getYahooMetadataClient(): YahooMetadataClient {
  if (!sharedMetadataClient) {
    const yf = new YahooFinance({
      suppressNotices: ['yahooSurvey'],
    });
    sharedMetadataClient = {
      quote: (symbols, moduleOptions) =>
        yf.quote(
          symbols as string & string[],
          { return: 'array' },
          moduleOptions as never
        ) as unknown as Promise<YahooQuoteLike[]>,
      quoteSummary: (symbol, queryOptions, moduleOptions) =>
        yf.quoteSummary(
          symbol,
          queryOptions,
          moduleOptions as never
        ) as unknown as Promise<{ assetProfile?: YahooAssetProfileLike }>,
    };
  }
  return sharedMetadataClient;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getBenchmarkMarketCapSettings(
  db: AnyPgDb
): Promise<MarketCapSettings> {
  try {
    const [row] = await db
      .select()
      .from(benchmarkSettings)
      .where(eq(benchmarkSettings.id, 1))
      .limit(1);
    if (!row) return { ...DEFAULT_MARKET_CAP_SETTINGS };
    return {
      large_cap_cutoff_cr: Number(row.large_cap_cutoff_cr),
      mid_cap_cutoff_cr: Number(row.mid_cap_cutoff_cr),
      cutoffs_label: row.cutoffs_label,
    };
  } catch {
    return { ...DEFAULT_MARKET_CAP_SETTINGS };
  }
}

export async function upsertBenchmarkMarketCapSettings(
  db: AnyPgDb,
  input: MarketCapSettings
): Promise<MarketCapSettings> {
  const large = Math.round(input.large_cap_cutoff_cr);
  const mid = Math.round(input.mid_cap_cutoff_cr);
  const label = input.cutoffs_label.trim();

  if (!Number.isFinite(large) || !Number.isFinite(mid) || mid <= 0 || large <= mid) {
    throw new Error(
      'Large Cap cutoff must be greater than Mid Cap cutoff, and both must be positive INR Crore values.'
    );
  }
  if (!label) {
    throw new Error('Cutoffs label is required.');
  }

  const now = new Date();
  await db
    .insert(benchmarkSettings)
    .values({
      id: 1,
      large_cap_cutoff_cr: large,
      mid_cap_cutoff_cr: mid,
      cutoffs_label: label,
      updated_at: now,
    })
    .onConflictDoUpdate({
      target: benchmarkSettings.id,
      set: {
        large_cap_cutoff_cr: large,
        mid_cap_cutoff_cr: mid,
        cutoffs_label: label,
        updated_at: now,
      },
    });

  return {
    large_cap_cutoff_cr: large,
    mid_cap_cutoff_cr: mid,
    cutoffs_label: label,
  };
}

export interface MetadataCoverageStats {
  total_symbols: number;
  large_cap_count: number;
  mid_cap_count: number;
  small_cap_count: number;
  unclassified_cap_count: number;
  with_sector_count: number;
  amfi_backed_count: number;
  latest_amfi_period: string | null;
  latest_market_cap_sync: string | null;
}

export interface AdminMetadataSummary extends MetadataCoverageStats {
  settings: MarketCapSettings;
}

export function computeCoverageStats(
  rows: ReadonlyArray<{
    symbol: string;
    sector?: string | null;
    market_cap_inr?: number | null;
    amfi_category?: AmfiCategory | null;
    amfi_period?: string | null;
    market_cap_updated_at?: Date | null;
  }>,
  settings: MarketCapSettings
): MetadataCoverageStats {
  let large = 0;
  let mid = 0;
  let small = 0;
  let unclassifiedCap = 0;
  let withSector = 0;
  let amfiBacked = 0;
  const amfiPeriods: Array<string | null | undefined> = [];
  let latestMcapSync: Date | null = null;

  for (const r of rows) {
    const cap = classifyMarketCap(r, settings);
    if (cap === 'Large Cap') large++;
    else if (cap === 'Mid Cap') mid++;
    else if (cap === 'Small Cap') small++;
    else unclassifiedCap++;

    if (classifySector(r) !== 'Unclassified') withSector++;
    if (r.amfi_category) {
      amfiBacked++;
      if (r.amfi_period?.trim()) {
        amfiPeriods.push(r.amfi_period);
      }
    }
    if (
      r.market_cap_updated_at &&
      (!latestMcapSync || r.market_cap_updated_at > latestMcapSync)
    ) {
      latestMcapSync = r.market_cap_updated_at;
    }
  }

  return {
    total_symbols: rows.length,
    large_cap_count: large,
    mid_cap_count: mid,
    small_cap_count: small,
    unclassified_cap_count: unclassifiedCap,
    with_sector_count: withSector,
    amfi_backed_count: amfiBacked,
    latest_amfi_period: pickMostFrequentAmfiPeriod(amfiPeriods),
    latest_market_cap_sync: latestMcapSync ? latestMcapSync.toISOString() : null,
  };
}

export async function getAdminMetadataSummary(
  db: AnyPgDb
): Promise<AdminMetadataSummary> {
  const [settings, holdingTickers, metaRows] = await Promise.all([
    getBenchmarkMarketCapSettings(db),
    db
      .selectDistinct({ yf_ticker: portfolioHoldings.yf_ticker })
      .from(portfolioHoldings),
    db.select().from(tickerMetadata),
  ]);

  const metaBySym = new Map(metaRows.map((m) => [m.symbol, m]));
  const combined = holdingTickers.map((h) => {
    const meta = metaBySym.get(h.yf_ticker);
    return {
      symbol: h.yf_ticker,
      sector: meta?.sector ?? null,
      market_cap_inr: meta?.market_cap_inr ?? null,
      amfi_category: meta?.amfi_category ?? null,
      amfi_period: meta?.amfi_period ?? null,
      market_cap_updated_at: meta?.market_cap_updated_at ?? null,
    };
  });

  return {
    settings,
    ...computeCoverageStats(combined, settings),
  };
}

export interface SyncTickerMetadataResult {
  requested: number;
  marketCapsUpdated: number;
  profilesUpdated: number;
  failedSymbols: string[];
  coverage: MetadataCoverageStats;
  dryRun: boolean;
}

export async function syncTickerMetadata(
  db: AnyPgDb,
  symbols?: string[],
  options?: {
    force?: boolean;
    dryRun?: boolean;
    client?: YahooMetadataClient;
    now?: Date;
    quoteBatchSize?: number;
    profileChunkSize?: number;
    chunkDelayMs?: number;
    timeoutMs?: number;
  }
): Promise<SyncTickerMetadataResult> {
  const now = options?.now ?? new Date();
  const force = Boolean(options?.force);
  const dryRun = Boolean(options?.dryRun);
  const client = options?.client ?? getYahooMetadataClient();
  const quoteBatchSize = options?.quoteBatchSize ?? DEFAULT_QUOTE_BATCH_SIZE;
  const profileChunkSize =
    options?.profileChunkSize ?? DEFAULT_PROFILE_CHUNK_SIZE;
  const chunkDelayMs = options?.chunkDelayMs ?? DEFAULT_PROFILE_DELAY_MS;
  const timeoutMs = options?.timeoutMs ?? 8_000;

  let targetSymbols: string[];
  if (symbols && symbols.length > 0) {
    targetSymbols = Array.from(
      new Set(
        symbols
          .map((s) => s.trim())
          .filter(Boolean)
          .filter((s) => !s.startsWith('^'))
          .map((s) => toYfTicker(s))
      )
    );
  } else {
    const distinctRows = await db
      .selectDistinct({ yf_ticker: portfolioHoldings.yf_ticker })
      .from(portfolioHoldings);
    targetSymbols = Array.from(
      new Set(
        distinctRows
          .map((r) => r.yf_ticker)
          .filter((s) => s && !s.startsWith('^'))
      )
    ).sort();
  }

  const settings = await getBenchmarkMarketCapSettings(db);
  if (targetSymbols.length === 0) {
    return {
      requested: 0,
      marketCapsUpdated: 0,
      profilesUpdated: 0,
      failedSymbols: [],
      coverage: computeCoverageStats([], settings),
      dryRun,
    };
  }

  const existingRows = await db
    .select()
    .from(tickerMetadata)
    .where(inArray(tickerMetadata.symbol, targetSymbols));

  const existingMap = new Map(existingRows.map((r) => [r.symbol, r]));
  const workingRows = new Map(
    targetSymbols.map((sym) => {
      const prev = existingMap.get(sym);
      return [
        sym,
        {
          symbol: sym,
          sector: prev?.sector ?? null,
          industry: prev?.industry ?? null,
          market_cap_inr: prev?.market_cap_inr ?? null,
          amfi_category: prev?.amfi_category ?? null,
          amfi_period: prev?.amfi_period ?? null,
          market_cap_updated_at: prev?.market_cap_updated_at ?? null,
          profile_updated_at: prev?.profile_updated_at ?? null,
        },
      ];
    })
  );

  const needsMcap = targetSymbols.filter((sym) => {
    if (force) return true;
    const prev = existingMap.get(sym);
    if (!prev || !prev.market_cap_updated_at || prev.market_cap_inr === null) {
      return true;
    }
    return now.getTime() - prev.market_cap_updated_at.getTime() > MARKET_CAP_STALE_MS;
  });

  const needsProfile = targetSymbols.filter((sym) => {
    if (force) return true;
    const prev = existingMap.get(sym);
    if (!prev || !prev.profile_updated_at) return true;
    const maxAge = prev.sector?.trim()
      ? PROFILE_STALE_MS
      : PROFILE_RETRY_EMPTY_MS;
    return now.getTime() - prev.profile_updated_at.getTime() > maxAge;
  });

  const failedSet = new Set<string>();
  let marketCapsUpdated = 0;
  let profilesUpdated = 0;

  // 1. Batched quote() calls for marketCap (deduped via Map before upsert)
  const mcapUpdatesMap = new Map<string, { symbol: string; marketCapInr: number }>();
  for (let i = 0; i < needsMcap.length; i += quoteBatchSize) {
    const batch = needsMcap.slice(i, i + quoteBatchSize);
    let results: YahooQuoteLike[] = [];
    try {
      const raw = await client.quote(batch, {
        fetchOptions: { signal: AbortSignal.timeout(timeoutMs) },
      });
      results = Array.isArray(raw) ? raw : raw ? [raw] : [];
    } catch {
      // Throttled per-symbol fallback so a 429 never triggers 25 parallel retries
      for (let j = 0; j < batch.length; j += profileChunkSize) {
        const sub = batch.slice(j, j + profileChunkSize);
        const settled = await Promise.allSettled(
          sub.map((sym) =>
            client.quote(sym, {
              fetchOptions: { signal: AbortSignal.timeout(timeoutMs) },
            })
          )
        );
        settled.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            const val = res.value;
            if (Array.isArray(val)) results.push(...val);
            else if (val) results.push(val);
          } else {
            failedSet.add(sub[idx]);
          }
        });
        if (j + profileChunkSize < batch.length && chunkDelayMs > 0) {
          await sleep(chunkDelayMs);
        }
      }
    }

    const foundInBatch = new Set<string>();
    for (const q of results) {
      const sym = q?.symbol?.trim().toUpperCase();
      if (!sym) continue;
      const yfSym = toYfTicker(sym);
      foundInBatch.add(yfSym);
      const currency = q.currency?.trim().toUpperCase();
      if (currency && currency !== 'INR') {
        failedSet.add(yfSym);
        continue;
      }
      if (
        typeof q.marketCap === 'number' &&
        Number.isFinite(q.marketCap) &&
        q.marketCap > 0
      ) {
        mcapUpdatesMap.set(yfSym, { symbol: yfSym, marketCapInr: q.marketCap });
        const cur = workingRows.get(yfSym);
        if (cur) {
          cur.market_cap_inr = q.marketCap;
          cur.market_cap_updated_at = now;
        }
      } else {
        failedSet.add(yfSym);
      }
    }

    for (const sym of batch) {
      if (!foundInBatch.has(sym)) {
        failedSet.add(sym);
      }
    }
  }

  const mcapUpdates = Array.from(mcapUpdatesMap.values());
  if (!dryRun && mcapUpdates.length > 0) {
    for (let i = 0; i < mcapUpdates.length; i += 200) {
      const chunk = mcapUpdates.slice(i, i + 200);
      await db
        .insert(tickerMetadata)
        .values(
          chunk.map((u) => ({
            symbol: u.symbol,
            market_cap_inr: u.marketCapInr,
            market_cap_updated_at: now,
          }))
        )
        .onConflictDoUpdate({
          target: tickerMetadata.symbol,
          set: {
            market_cap_inr: sql`excluded.market_cap_inr`,
            market_cap_updated_at: sql`excluded.market_cap_updated_at`,
          },
        });
    }
  }
  marketCapsUpdated = mcapUpdates.length;

  // 2. Gentle chunked quoteSummary(assetProfile) calls for sector/industry (deduped via Map)
  const profileUpdatesMap = new Map<
    string,
    { symbol: string; sector: string | null; industry: string | null }
  >();

  for (let i = 0; i < needsProfile.length; i += profileChunkSize) {
    const chunk = needsProfile.slice(i, i + profileChunkSize);
    const settled = await Promise.allSettled(
      chunk.map(async (sym) => {
        const res = await client.quoteSummary(
          sym,
          { modules: ['assetProfile'] },
          { fetchOptions: { signal: AbortSignal.timeout(timeoutMs) } }
        );
        const ap = res?.assetProfile;
        return {
          symbol: sym,
          sector: ap?.sector?.trim() || null,
          industry: ap?.industry?.trim() || null,
        };
      })
    );

    settled.forEach((res, idx) => {
      const sym = chunk[idx];
      if (res.status === 'fulfilled') {
        profileUpdatesMap.set(sym, res.value);
        const cur = workingRows.get(sym);
        if (cur) {
          cur.sector = res.value.sector ?? cur.sector;
          cur.industry = res.value.industry ?? cur.industry;
          cur.profile_updated_at = now;
        }
      } else {
        failedSet.add(sym);
      }
    });

    if (i + profileChunkSize < needsProfile.length && chunkDelayMs > 0) {
      await sleep(chunkDelayMs);
    }
  }

  const profileUpdates = Array.from(profileUpdatesMap.values());
  if (!dryRun && profileUpdates.length > 0) {
    for (let i = 0; i < profileUpdates.length; i += 200) {
      const chunk = profileUpdates.slice(i, i + 200);
      await db
        .insert(tickerMetadata)
        .values(
          chunk.map((u) => ({
            symbol: u.symbol,
            sector: u.sector,
            industry: u.industry,
            profile_updated_at: now,
          }))
        )
        .onConflictDoUpdate({
          target: tickerMetadata.symbol,
          set: {
            sector: sql`COALESCE(excluded.sector, ${tickerMetadata.sector})`,
            industry: sql`COALESCE(excluded.industry, ${tickerMetadata.industry})`,
            profile_updated_at: sql`excluded.profile_updated_at`,
          },
        });
    }
  }
  profilesUpdated = profileUpdates.length;

  const failedSymbols = Array.from(failedSet).sort();
  if (failedSymbols.length > 0) {
    console.warn(
      JSON.stringify({
        event: 'ticker_metadata_sync_partial',
        requested: targetSymbols.length,
        marketCapsUpdated,
        profilesUpdated,
        failedCount: failedSymbols.length,
        sampleFailed: failedSymbols.slice(0, 10),
      })
    );
  }

  return {
    requested: targetSymbols.length,
    marketCapsUpdated,
    profilesUpdated,
    failedSymbols,
    coverage: computeCoverageStats(Array.from(workingRows.values()), settings),
    dryRun,
  };
}

export interface ParsedAmfiRow {
  symbol: string;
  yf_ticker: string;
  amfi_category: AmfiCategory;
  amfi_rank: number | null;
  avg_mcap_cr: number | null;
}

export interface ParsedAmfiUploadResult {
  rows: ParsedAmfiRow[];
  suggested_large_cap_cutoff_cr: number | null;
  suggested_mid_cap_cutoff_cr: number | null;
  detected_period: string | null;
}

function normalizeAmfiCategory(raw: string): AmfiCategory | null {
  const cleaned = raw.trim().toLowerCase().replace(/[-_]+/g, ' ');
  if (cleaned === 'large cap' || cleaned === 'largecap' || cleaned === 'large') {
    return 'Large Cap';
  }
  if (cleaned === 'mid cap' || cleaned === 'midcap' || cleaned === 'mid') {
    return 'Mid Cap';
  }
  if (cleaned === 'small cap' || cleaned === 'smallcap' || cleaned === 'small') {
    return 'Small Cap';
  }
  return null;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function parseNumericCell(val: string): number | null {
  const cleaned = val.replace(/[₹,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function findHeaderColumn(
  headers: string[],
  patterns: RegExp[]
): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => pat.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function rowsFromGrid(
  grid: string[][],
  filename: string
): ParsedAmfiUploadResult {
  // Find header row in first 15 rows (AMFI spreadsheets often have title banner rows)
  let headerIdx = -1;
  let symCol = -1;
  let catCol = -1;
  let rankCol = -1;
  let mcapCol = -1;

  for (let r = 0; r < Math.min(15, grid.length); r++) {
    const norm = grid[r].map((c) => c.trim().toLowerCase().replace(/\s+/g, ' '));
    const s = findHeaderColumn(norm, [
      /^nse symbol$/,
      /^symbol$/,
      /^nse ticker$/,
      /^ticker$/,
    ]);
    const c = findHeaderColumn(norm, [
      /sebi.*categor/,
      /market cap.*categor/,
      /categoriz/,
      /^category$/,
      /^amfi.*categor/,
    ]);
    if (s !== -1 && c !== -1) {
      headerIdx = r;
      symCol = s;
      catCol = c;
      rankCol = findHeaderColumn(norm, [/^sr\.?\s*no/, /^rank$/, /^s\.?\s*no/]);
      mcapCol = findHeaderColumn(norm, [
        /average.*all exchanges/,
        /average.*market cap/,
        /avg.*m\.?\s*cap/,
        /market cap.*cr/,
      ]);
      break;
    }
  }

  if (headerIdx === -1) {
    throw new AmfiUploadValidationError(
      'Could not find NSE Symbol and Category columns in the uploaded file.'
    );
  }

  const parsedMap = new Map<string, ParsedAmfiRow>();
  for (let r = headerIdx + 1; r < grid.length; r++) {
    const row = grid[r];
    if (!row || row.length === 0) continue;
    const rawSym = (row[symCol] ?? '').trim().toUpperCase();
    const rawCat = (row[catCol] ?? '').trim();
    if (!rawSym || rawSym === 'NA' || rawSym === '-' || rawSym === 'N/A') {
      continue;
    }
    const category = normalizeAmfiCategory(rawCat);
    if (!category) continue;
    const cleanSym = toNseSymbol(rawSym);
    if (!/^[A-Z0-9&-]{1,24}$/.test(cleanSym)) continue;

    const rankVal = rankCol !== -1 ? parseNumericCell(row[rankCol] ?? '') : null;
    const mcapVal = mcapCol !== -1 ? parseNumericCell(row[mcapCol] ?? '') : null;

    parsedMap.set(cleanSym, {
      symbol: cleanSym,
      yf_ticker: toYfTicker(cleanSym),
      amfi_category: category,
      amfi_rank: rankVal !== null ? Math.round(rankVal) : null,
      avg_mcap_cr: mcapVal,
    });
  }

  const rows = Array.from(parsedMap.values());
  const largeMcaps = rows
    .filter((r) => r.amfi_category === 'Large Cap' && r.avg_mcap_cr !== null)
    .map((r) => r.avg_mcap_cr!);
  const midMcaps = rows
    .filter((r) => r.amfi_category === 'Mid Cap' && r.avg_mcap_cr !== null)
    .map((r) => r.avg_mcap_cr!);

  const round100 = (n: number) => Math.round(n / 100) * 100;
  const suggestedLarge =
    largeMcaps.length > 0 ? round100(Math.min(...largeMcaps)) : null;
  const suggestedMid =
    midMcaps.length > 0 ? round100(Math.min(...midMcaps)) : null;

  const periodMatch = filename.match(
    /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-\s]*(?:to[-\s]*)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?[a-z]*[-\s]*(20\d{2})/i
  );

  return {
    rows,
    suggested_large_cap_cutoff_cr: suggestedLarge,
    suggested_mid_cap_cutoff_cr: suggestedMid,
    detected_period: periodMatch ? periodMatch[0].replace(/\s+/g, ' ') : null,
  };
}

export async function parseAmfiUploadBuffer(
  buffer: Uint8Array,
  filename: string
): Promise<ParsedAmfiUploadResult> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const grid = lines.map(parseCsvLine);
    return rowsFromGrid(grid, filename);
  }

  if (lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer) as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new AmfiUploadValidationError(
        'Uploaded Excel workbook has no worksheets.'
      );
    }
    const grid: string[][] = [];
    ws.eachRow((row) => {
      const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
      grid.push(
        vals.map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (typeof cell === 'object') {
            if ('error' in cell) return '';
            if ('richText' in cell && Array.isArray((cell as { richText?: unknown[] }).richText)) {
              return ((cell as { richText: Array<{ text?: unknown }> }).richText)
                .map((r) => String(r?.text ?? ''))
                .join('');
            }
            if ('result' in cell) {
              const res = (cell as { result?: unknown }).result;
              if (res && typeof res === 'object' && 'error' in res) return '';
              return String(res ?? '');
            }
            if ('text' in cell) {
              return String((cell as { text?: unknown }).text ?? '');
            }
          }
          return String(cell);
        })
      );
    });
    return rowsFromGrid(grid, filename);
  }

  throw new AmfiUploadValidationError(
    'Unsupported file format. Upload an .xlsx or .csv file.'
  );
}

export async function applyAmfiUpload(
  db: AnyPgDb,
  parsed: ParsedAmfiUploadResult,
  options: { amfiPeriod: string; applyCutoffs?: boolean }
): Promise<{
  uploadedRows: number;
  matchedSymbolsUpdated: number;
  trackedPortfolioMatches: number;
  cutoffsUpdated: MarketCapSettings | null;
}> {
  const periodLabel = formatAmfiPeriodLabel(
    options.amfiPeriod.trim() || parsed.detected_period
  );
  const periodValue = periodLabel.replace(/^AMFI\s+/i, '').trim() || 'Official List';

  // Dedupe uploaded rows by yf_ticker before batch upsert
  const uniqueRowsMap = new Map<string, ParsedAmfiRow>();
  for (const r of parsed.rows) {
    uniqueRowsMap.set(r.yf_ticker.toUpperCase(), r);
  }
  const uniqueRows = Array.from(uniqueRowsMap.values());

  const holdingRows = await db
    .selectDistinct({ yf_ticker: portfolioHoldings.yf_ticker })
    .from(portfolioHoldings);
  const holdingSet = new Set(holdingRows.map((r) => r.yf_ticker.toUpperCase()));
  const trackedPortfolioMatches = uniqueRows.filter((r) =>
    holdingSet.has(r.yf_ticker.toUpperCase())
  ).length;

  await db.transaction(async (tx) => {
    for (let i = 0; i < uniqueRows.length; i += 250) {
      const chunk = uniqueRows.slice(i, i + 250);
      await tx
        .insert(tickerMetadata)
        .values(
          chunk.map((r) => ({
            symbol: r.yf_ticker,
            amfi_category: r.amfi_category,
            amfi_rank: r.amfi_rank,
            amfi_period: periodValue,
          }))
        )
        .onConflictDoUpdate({
          target: tickerMetadata.symbol,
          set: {
            amfi_category: sql`excluded.amfi_category`,
            amfi_rank: sql`excluded.amfi_rank`,
            amfi_period: sql`excluded.amfi_period`,
          },
        });
    }

    // Clear stale AMFI categorization on symbols no longer present in the new period list
    await tx
      .update(tickerMetadata)
      .set({
        amfi_category: null,
        amfi_rank: null,
        amfi_period: null,
      })
      .where(
        and(
          isNotNull(tickerMetadata.amfi_period),
          ne(tickerMetadata.amfi_period, periodValue)
        )
      );
  });

  let cutoffsUpdated: MarketCapSettings | null = null;
  if (
    options.applyCutoffs &&
    parsed.suggested_large_cap_cutoff_cr &&
    parsed.suggested_mid_cap_cutoff_cr &&
    parsed.suggested_large_cap_cutoff_cr > parsed.suggested_mid_cap_cutoff_cr
  ) {
    cutoffsUpdated = await upsertBenchmarkMarketCapSettings(db, {
      large_cap_cutoff_cr: parsed.suggested_large_cap_cutoff_cr,
      mid_cap_cutoff_cr: parsed.suggested_mid_cap_cutoff_cr,
      cutoffs_label: formatAmfiPeriodLabel(periodValue),
    });
  }

  return {
    uploadedRows: uniqueRows.length,
    matchedSymbolsUpdated: uniqueRows.length,
    trackedPortfolioMatches,
    cutoffsUpdated,
  };
}
