import { eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import { indexConstituents } from '@/db/schema';
import { normalizeMarketTicker, toYfTicker } from '@/lib/market-data/yahoo';
import type { MarketCode } from '@/lib/markets/registry';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const INDEX_KEYS = [
  'NIFTY_50',
  'NIFTY_NEXT_50',
  'NIFTY_100',
  'NIFTY_MIDCAP_150',
  'NIFTY_SMALLCAP_250',
  'NIFTY_500',
  'SP500',
  'NASDAQ_100',
] as const;

export type IndexKey = (typeof INDEX_KEYS)[number];

export interface IndexUniverseMetadata {
  key: IndexKey;
  label: string;
  market: MarketCode;
  csvFile?: string;
  minCount: number;
  urls: readonly string[];
}

function buildNseUrls(csvFile: string): readonly string[] {
  return [
    `https://www.niftyindices.com/IndexConstituent/${csvFile}`,
    `https://nsearchives.nseindia.com/content/indices/${csvFile}`,
  ];
}

export const INDEX_UNIVERSE_REGISTRY: Record<IndexKey, IndexUniverseMetadata> = {
  NIFTY_50: {
    key: 'NIFTY_50',
    label: 'Nifty 50',
    market: 'IN',
    csvFile: 'ind_nifty50list.csv',
    minCount: 45,
    urls: buildNseUrls('ind_nifty50list.csv'),
  },
  NIFTY_NEXT_50: {
    key: 'NIFTY_NEXT_50',
    label: 'Nifty Next 50',
    market: 'IN',
    csvFile: 'ind_niftynext50list.csv',
    minCount: 45,
    urls: buildNseUrls('ind_niftynext50list.csv'),
  },
  NIFTY_100: {
    key: 'NIFTY_100',
    label: 'Nifty 100',
    market: 'IN',
    csvFile: 'ind_nifty100list.csv',
    minCount: 90,
    urls: buildNseUrls('ind_nifty100list.csv'),
  },
  NIFTY_MIDCAP_150: {
    key: 'NIFTY_MIDCAP_150',
    label: 'Nifty Midcap 150',
    market: 'IN',
    csvFile: 'ind_niftymidcap150list.csv',
    minCount: 135,
    urls: buildNseUrls('ind_niftymidcap150list.csv'),
  },
  NIFTY_SMALLCAP_250: {
    key: 'NIFTY_SMALLCAP_250',
    label: 'Nifty Smallcap 250',
    market: 'IN',
    csvFile: 'ind_niftysmallcap250list.csv',
    minCount: 225,
    urls: buildNseUrls('ind_niftysmallcap250list.csv'),
  },
  NIFTY_500: {
    key: 'NIFTY_500',
    label: 'Nifty 500',
    market: 'IN',
    csvFile: 'ind_nifty500list.csv',
    minCount: 450,
    urls: buildNseUrls('ind_nifty500list.csv'),
  },
  SP500: {
    key: 'SP500',
    label: 'S&P 500',
    market: 'US',
    minCount: 480,
    urls: [],
  },
  NASDAQ_100: {
    key: 'NASDAQ_100',
    label: 'Nasdaq 100',
    market: 'US',
    minCount: 90,
    urls: [],
  },
};

export const INDIA_INDEX_KEYS: readonly IndexKey[] = [
  'NIFTY_50',
  'NIFTY_NEXT_50',
  'NIFTY_100',
  'NIFTY_MIDCAP_150',
  'NIFTY_SMALLCAP_250',
  'NIFTY_500',
];

export const CONSTITUENT_REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface ParsedConstituentRow {
  symbol: string;
  yf_ticker: string;
  company_name: string | null;
  isin: string | null;
  series?: string | null;
  source_url: string | null;
}

export interface SyncIndexResult {
  indexKey: IndexKey;
  status: 'updated' | 'skipped_error';
  count: number;
  sourceUrl?: string;
  error?: string;
}

export interface UniverseViolation {
  ticker: string;
  company: string;
  indexKey: IndexKey;
  indexLabel: string;
}

export interface UniverseCheckResult {
  status: 'unconstrained' | 'roster_unavailable' | 'passed' | 'failed';
  indexKey: IndexKey | null;
  indexLabel: string | null;
  violations: UniverseViolation[];
  rosterCount: number;
  updatedAt?: string | null;
}

export class OutOfUniverseTickersError extends Error {
  readonly code = 'OUT_OF_UNIVERSE_TICKERS' as const;
  readonly violations: UniverseViolation[];
  readonly indexKey: IndexKey;
  readonly indexLabel: string;

  constructor(params: {
    violations: UniverseViolation[];
    indexKey: IndexKey;
    indexLabel: string;
  }) {
    super(
      `Cannot lock: ${params.violations.length} ticker(s) are not constituents of ${params.indexLabel}.`
    );
    this.name = 'OutOfUniverseTickersError';
    this.violations = params.violations;
    this.indexKey = params.indexKey;
    this.indexLabel = params.indexLabel;
  }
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

function parseConstituentCsvForMarket(
  csvText: string,
  market: MarketCode,
  sourceUrl: string | null = null
): ParsedConstituentRow[] {
  const cleanedText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    return [];
  }

  let headerIdx = -1;
  let symCol = -1;
  let nameCol = -1;
  let isinCol = -1;
  let seriesCol = -1;

  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const headers = parseCsvLine(lines[i]).map((h) =>
      h.trim().toLowerCase().replace(/\s+/g, ' ')
    );
    const s = headers.findIndex(
      (h) => h === 'symbol' || h === 'nse symbol' || h === 'ticker'
    );
    if (s !== -1) {
      headerIdx = i;
      symCol = s;
      nameCol = headers.findIndex(
        (h) =>
          h === 'company name' ||
          h === 'security' ||
          h === 'company' ||
          h === 'name'
      );
      isinCol = headers.findIndex((h) => h === 'isin code' || h === 'isin');
      seriesCol = headers.findIndex((h) => h === 'series');
      break;
    }
  }

  if (headerIdx === -1 || symCol === -1) {
    return [];
  }

  const deduped = new Map<string, ParsedConstituentRow>();
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const rawSymbol = cols[symCol] ?? '';
    const symbol = rawSymbol.trim().toUpperCase();
    if (!symbol || /^DUMMY/i.test(symbol)) {
      continue;
    }
    const normalizedSym =
      market === 'IN'
        ? symbol.replace(/\.(?:NS|BO)$/i, '')
        : normalizeMarketTicker(symbol, 'US');
    if (!normalizedSym || /^DUMMY/i.test(normalizedSym)) {
      continue;
    }
    if (deduped.has(normalizedSym)) {
      continue;
    }

    const companyName =
      nameCol !== -1 ? (cols[nameCol]?.trim() || null) : null;
    const isin = isinCol !== -1 ? (cols[isinCol]?.trim() || null) : null;
    const series = seriesCol !== -1 ? (cols[seriesCol]?.trim() || null) : null;

    deduped.set(normalizedSym, {
      symbol: normalizedSym,
      yf_ticker:
        market === 'IN'
          ? `${normalizedSym}.NS`
          : toYfTicker(normalizedSym, 'US'),
      company_name: companyName,
      isin,
      series,
      source_url: sourceUrl,
    });
  }

  return Array.from(deduped.values());
}

export function parseNseConstituentCsv(
  csvText: string,
  sourceUrl: string | null = null
): ParsedConstituentRow[] {
  return parseConstituentCsvForMarket(csvText, 'IN', sourceUrl);
}

export function parseConstituentCsv(
  csvText: string,
  indexKey: IndexKey,
  sourceUrl: string | null = null
): ParsedConstituentRow[] {
  const cfg = INDEX_UNIVERSE_REGISTRY[indexKey];
  return parseConstituentCsvForMarket(csvText, cfg.market, sourceUrl);
}

function matchIndexPhrase(
  text: string,
  market: MarketCode
): IndexKey | null {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized || normalized.startsWith('^')) return null;

  if (market === 'US') {
    if (/\b(?:nasdaq[\s-]*100|ndx)\b/i.test(normalized)) return 'NASDAQ_100';
    if (/\b(?:s\s*&\s*p[\s-]*500|sp[\s-]*500)\b/i.test(normalized)) {
      return 'SP500';
    }
    return null;
  }

  // Match more specific NSE index names before broader ones.
  if (/\b(?:nifty[\s-]*)?small[\s-]*cap[\s-]*250\b/i.test(normalized)) {
    return 'NIFTY_SMALLCAP_250';
  }
  if (/\b(?:nifty[\s-]*)?mid[\s-]*cap[\s-]*150\b/i.test(normalized)) {
    return 'NIFTY_MIDCAP_150';
  }
  if (/\b(?:nifty[\s-]*next[\s-]*50|junior[\s-]*nifty)\b/i.test(normalized)) {
    return 'NIFTY_NEXT_50';
  }
  if (/\bnifty[\s-]*100\b/i.test(normalized)) {
    return 'NIFTY_100';
  }
  if (/\bnifty[\s-]*500\b/i.test(normalized)) {
    return 'NIFTY_500';
  }
  if (/\bnifty[\s-]*50\b/i.test(normalized)) {
    return 'NIFTY_50';
  }
  return null;
}

export function resolveUniverseIndexKey(input: {
  universeLabel?: string | null;
  benchmarkIndex?: string | null;
  prompt?: string | null;
  market: MarketCode;
}): IndexKey | null {
  const candidates = [
    input.universeLabel,
    input.benchmarkIndex,
    input.prompt,
  ];
  for (const candidate of candidates) {
    if (!candidate?.trim()) continue;
    const matched = matchIndexPhrase(candidate, input.market);
    if (matched) return matched;
  }
  return null;
}

async function fetchCsvWithFallbackUrls(
  urls: readonly string[],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ csvText: string; sourceUrl: string }> {
  let lastError = 'No constituent feed URL configured.';
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/csv,*/*',
          Referer: 'https://www.niftyindices.com/',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${url}`;
        continue;
      }
      const csvText = await res.text();
      return { csvText, sourceUrl: url };
    } catch (err) {
      lastError =
        err instanceof Error ? `${err.message} (${url})` : String(err ?? '');
    }
  }
  throw new Error(lastError);
}

async function replaceRosterTransactionally(
  db: AnyPgDb,
  indexKey: IndexKey,
  rows: readonly ParsedConstituentRow[],
  now: Date
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(indexConstituents)
      .where(eq(indexConstituents.index_key, indexKey));
    for (let i = 0; i < rows.length; i += 250) {
      const chunk = rows.slice(i, i + 250);
      await tx.insert(indexConstituents).values(
        chunk.map((row) => ({
          index_key: indexKey,
          symbol: row.symbol,
          yf_ticker: row.yf_ticker,
          company_name: row.company_name,
          isin: row.isin,
          source_url: row.source_url,
          updated_at: now,
        }))
      );
    }
  });
}

export async function syncIndexConstituents(
  db: AnyPgDb,
  indexKeys?: readonly IndexKey[],
  options?: {
    csvOverride?: { indexKey: IndexKey; csvText: string; sourceUrl?: string };
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: Date;
  }
): Promise<SyncIndexResult[]> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const now = options?.now ?? new Date();

  if (options?.csvOverride) {
    const { indexKey, csvText, sourceUrl } = options.csvOverride;
    const cfg = INDEX_UNIVERSE_REGISTRY[indexKey];
    const parsed = parseConstituentCsv(
      csvText,
      indexKey,
      sourceUrl ?? 'manual_upload'
    );
    if (parsed.length < cfg.minCount) {
      return [
        {
          indexKey,
          status: 'skipped_error',
          count: parsed.length,
          error: `Parsed ${parsed.length} rows, below minimum threshold (${cfg.minCount}) for ${cfg.label}. Existing roster preserved.`,
        },
      ];
    }
    await replaceRosterTransactionally(db, indexKey, parsed, now);
    return [
      {
        indexKey,
        status: 'updated',
        count: parsed.length,
        sourceUrl: sourceUrl ?? 'manual_upload',
      },
    ];
  }

  const targets =
    indexKeys && indexKeys.length > 0 ? indexKeys : INDIA_INDEX_KEYS;
  const results: SyncIndexResult[] = [];

  for (const indexKey of targets) {
    const cfg = INDEX_UNIVERSE_REGISTRY[indexKey];
    if (cfg.urls.length === 0) {
      results.push({
        indexKey,
        status: 'skipped_error',
        count: 0,
        error: `No automated CSV feed configured for ${cfg.label}; upload via { indexKey, csvText }.`,
      });
      continue;
    }

    try {
      const { csvText, sourceUrl } = await fetchCsvWithFallbackUrls(
        cfg.urls,
        fetchImpl,
        timeoutMs
      );
      const parsed = parseConstituentCsv(csvText, indexKey, sourceUrl);
      if (parsed.length < cfg.minCount) {
        results.push({
          indexKey,
          status: 'skipped_error',
          count: parsed.length,
          sourceUrl,
          error: `Parsed ${parsed.length} rows, below minimum threshold (${cfg.minCount}) for ${cfg.label}. Existing roster preserved.`,
        });
        continue;
      }

      await replaceRosterTransactionally(db, indexKey, parsed, now);
      results.push({
        indexKey,
        status: 'updated',
        count: parsed.length,
        sourceUrl,
      });
    } catch (err) {
      results.push({
        indexKey,
        status: 'skipped_error',
        count: 0,
        error:
          err instanceof Error
            ? err.message
            : `Failed to sync ${cfg.label} constituents.`,
      });
    }
  }

  return results;
}

export async function validateHoldingsUniverse(
  db: AnyPgDb,
  input: {
    indexKey: IndexKey | null;
    holdings: ReadonlyArray<{
      symbol: string;
      company_name?: string | null;
      company?: string | null;
    }>;
  }
): Promise<UniverseCheckResult> {
  if (!input.indexKey) {
    return {
      status: 'unconstrained',
      indexKey: null,
      indexLabel: null,
      violations: [],
      rosterCount: 0,
      updatedAt: null,
    };
  }

  const cfg = INDEX_UNIVERSE_REGISTRY[input.indexKey];
  const rows = await db
    .select({
      symbol: indexConstituents.symbol,
      updated_at: indexConstituents.updated_at,
    })
    .from(indexConstituents)
    .where(eq(indexConstituents.index_key, input.indexKey));

  const rosterCount = rows.length;
  let latestUpdatedMs = 0;
  let latestUpdatedIso: string | null = null;
  const symbolSet = new Set<string>();
  for (const r of rows) {
    symbolSet.add(r.symbol.trim().toUpperCase());
    const ms = r.updated_at?.getTime() ?? 0;
    if (ms > latestUpdatedMs) {
      latestUpdatedMs = ms;
      latestUpdatedIso = r.updated_at.toISOString();
    }
  }

  if (rosterCount < cfg.minCount) {
    return {
      status: 'roster_unavailable',
      indexKey: input.indexKey,
      indexLabel: cfg.label,
      violations: [],
      rosterCount,
      updatedAt: latestUpdatedIso,
    };
  }

  const violations: UniverseViolation[] = [];
  for (const h of input.holdings) {
    const cleanTicker = normalizeMarketTicker(h.symbol, cfg.market);
    if (!cleanTicker || !symbolSet.has(cleanTicker)) {
      violations.push({
        ticker: cleanTicker || h.symbol.trim().toUpperCase(),
        company:
          h.company_name?.trim() || h.company?.trim() || cleanTicker || h.symbol,
        indexKey: input.indexKey,
        indexLabel: cfg.label,
      });
    }
  }

  return {
    status: violations.length > 0 ? 'failed' : 'passed',
    indexKey: input.indexKey,
    indexLabel: cfg.label,
    violations,
    rosterCount,
    updatedAt: latestUpdatedIso,
  };
}

export async function loadUniverseConstituentSymbols(
  db: AnyPgDb,
  input: {
    universeLabel?: string | null;
    benchmarkIndex?: string | null;
    prompt?: string | null;
    market: MarketCode;
  }
): Promise<{
  indexKey: IndexKey;
  indexLabel: string;
  symbols: string[];
  updatedAt: string | null;
} | null> {
  const indexKey = resolveUniverseIndexKey(input);
  if (!indexKey) return null;

  const cfg = INDEX_UNIVERSE_REGISTRY[indexKey];
  const rows = await db
    .select({
      symbol: indexConstituents.symbol,
      updated_at: indexConstituents.updated_at,
    })
    .from(indexConstituents)
    .where(eq(indexConstituents.index_key, indexKey))
    .orderBy(sql`${indexConstituents.symbol} asc`);

  if (rows.length < cfg.minCount) {
    return null;
  }

  let latestUpdatedMs = 0;
  let updatedAt: string | null = null;
  const symbols: string[] = [];
  for (const r of rows) {
    const clean = r.symbol.trim().toUpperCase();
    if (clean) symbols.push(clean);
    const ms = r.updated_at?.getTime() ?? 0;
    if (ms > latestUpdatedMs) {
      latestUpdatedMs = ms;
      updatedAt = r.updated_at.toISOString();
    }
  }

  if (symbols.length < cfg.minCount) {
    return null;
  }

  return {
    indexKey,
    indexLabel: cfg.label,
    symbols,
    updatedAt,
  };
}

export async function getIndiaRostersFreshness(
  db: AnyPgDb
): Promise<{
  syncedCount: number;
  oldestUpdatedAt: Date | null;
  needsRefresh: boolean;
}> {
  const rows = await db
    .select({
      index_key: indexConstituents.index_key,
      oldest: sql<Date>`min(${indexConstituents.updated_at})`,
      cnt: sql<number>`count(*)`,
    })
    .from(indexConstituents)
    .groupBy(indexConstituents.index_key);

  const byKey = new Map<string, { oldest: Date | null; count: number }>();
  for (const r of rows) {
    byKey.set(r.index_key, {
      oldest: r.oldest ? new Date(r.oldest) : null,
      count: Number(r.cnt ?? 0),
    });
  }

  let syncedCount = 0;
  let oldest: Date | null = null;
  let anyMissing = false;

  for (const key of INDIA_INDEX_KEYS) {
    const cfg = INDEX_UNIVERSE_REGISTRY[key];
    const info = byKey.get(key);
    if (!info || info.count < cfg.minCount || !info.oldest) {
      anyMissing = true;
      continue;
    }
    syncedCount++;
    if (!oldest || info.oldest < oldest) {
      oldest = info.oldest;
    }
  }

  const isStale =
    !oldest || Date.now() - oldest.getTime() > CONSTITUENT_REFRESH_TTL_MS;

  return {
    syncedCount,
    oldestUpdatedAt: oldest,
    needsRefresh: anyMissing || isStale,
  };
}
