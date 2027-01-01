import type {
  CitedSourceItem,
  ExcludedCandidateItem,
  ReasoningType,
} from '@/db/schema';

export function sanitizeDisplayUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeSourceUrl(rawUrl: string): string | null {
  const safe = sanitizeDisplayUrl(rawUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    parsed.hash = '';
    const href = parsed.toString();
    return href.endsWith('/') && parsed.pathname !== '/'
      ? href.slice(0, -1)
      : href;
  } catch {
    return null;
  }
}

export function extractDomainFromUrl(rawUrl: string, fallback?: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return (fallback?.trim().toLowerCase().replace(/^www\./, '') || 'source');
  }
}

function truncateExcerpt(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}

export function normalizeCitedSources(
  rawSources: ReadonlyArray<{
    url?: string | null;
    title?: string | null;
    domain?: string | null;
    excerpt?: string | null;
    cited?: boolean;
  }>
): CitedSourceItem[] {
  const byKey = new Map<string, CitedSourceItem>();
  for (const item of rawSources) {
    if (!item?.url) continue;
    const normalizedUrl = normalizeSourceUrl(item.url);
    if (!normalizedUrl) continue;
    const key = normalizedUrl.toLowerCase();
    const domain =
      item.domain?.trim().toLowerCase().replace(/^www\./, '') ||
      extractDomainFromUrl(normalizedUrl);
    const title = item.title?.trim() || undefined;
    const excerpt = truncateExcerpt(item.excerpt);
    const cited = Boolean(item.cited);

    const existing = byKey.get(key);
    if (existing) {
      // Upgrade consulted -> cited if seen again as cited; fill missing title/excerpt
      existing.cited = existing.cited || cited;
      if (!existing.title && title) existing.title = title;
      if (!existing.excerpt && excerpt) existing.excerpt = excerpt;
      continue;
    }

    byKey.set(key, {
      url: normalizedUrl,
      domain,
      cited,
      ...(title ? { title } : {}),
      ...(excerpt ? { excerpt } : {}),
    });
  }
  return Array.from(byKey.values());
}

export interface OpenRouterReasoningDetailLike {
  type?: string;
  text?: string;
  summary?: string;
  data?: string;
  id?: string | null;
  index?: number;
}

/**
 * Parses OpenRouter `reasoning_details` blocks:
 * - `reasoning.text` -> raw reasoning trace (`reasoning_type = 'raw'`)
 * - `reasoning.summary` -> reasoning summary (`reasoning_type = 'summary'`)
 * - `reasoning.encrypted` -> strictly ignored (never persisted or rendered)
 */
export function parseOpenRouterReasoningDetails(
  details: ReadonlyArray<OpenRouterReasoningDetailLike> | null | undefined
): { reasoningTrace: string | null; reasoningType: ReasoningType | null } {
  if (!Array.isArray(details) || details.length === 0) {
    return { reasoningTrace: null, reasoningType: null };
  }

  const rawBlocks = new Map<string, string[]>();
  const rawOrder: string[] = [];
  const summaryBlocks = new Map<string, string[]>();
  const summaryOrder: string[] = [];

  for (const block of details) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'reasoning.encrypted') {
      continue;
    }
    const key =
      typeof block.index === 'number'
        ? `idx:${block.index}`
        : typeof block.id === 'string' && block.id.trim()
          ? `id:${block.id.trim()}`
          : 'default';

    if (block.type === 'reasoning.text' && typeof block.text === 'string') {
      if (!rawBlocks.has(key)) {
        rawBlocks.set(key, []);
        rawOrder.push(key);
      }
      rawBlocks.get(key)!.push(block.text);
    } else if (
      block.type === 'reasoning.summary' &&
      typeof block.summary === 'string'
    ) {
      if (!summaryBlocks.has(key)) {
        summaryBlocks.set(key, []);
        summaryOrder.push(key);
      }
      summaryBlocks.get(key)!.push(block.summary);
    }
  }

  const rawJoined = rawOrder
    .map((k) => rawBlocks.get(k)!.join('').trim())
    .filter(Boolean)
    .join('\n\n');
  if (rawJoined.length > 0) {
    return { reasoningTrace: rawJoined, reasoningType: 'raw' };
  }

  const summaryJoined = summaryOrder
    .map((k) => summaryBlocks.get(k)!.join('').trim())
    .filter(Boolean)
    .join('\n\n');
  if (summaryJoined.length > 0) {
    return { reasoningTrace: summaryJoined, reasoningType: 'summary' };
  }

  return { reasoningTrace: null, reasoningType: null };
}

export interface OpenRouterAnnotationLike {
  type?: string;
  uncited?: boolean;
  url?: string;
  title?: string;
  content?: string;
  excerpt?: string;
  url_citation?: {
    url?: string;
    title?: string;
    content?: string;
    excerpt?: string;
    uncited?: boolean;
  };
}

/**
 * Extracts OpenRouter `url_citation` annotations including entries marked `uncited: true`.
 */
export function extractOpenRouterAnnotations(
  annotations: ReadonlyArray<OpenRouterAnnotationLike> | null | undefined
): CitedSourceItem[] {
  if (!Array.isArray(annotations) || annotations.length === 0) {
    return [];
  }

  const candidates: Array<{
    url?: string;
    title?: string;
    excerpt?: string;
    cited: boolean;
  }> = [];

  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object' || ann.type !== 'url_citation') {
      continue;
    }
    const inner = ann.url_citation;
    const url = inner?.url ?? ann.url;
    if (!url || typeof url !== 'string') continue;

    const isUncited = Boolean(inner?.uncited ?? ann.uncited);
    candidates.push({
      url,
      title: inner?.title ?? ann.title,
      excerpt: inner?.content ?? inner?.excerpt ?? ann.content ?? ann.excerpt,
      cited: !isUncited,
    });
  }

  return normalizeCitedSources(candidates);
}

export interface GoogleGroundingMetadataLike {
  webSearchQueries?: string[];
  groundingChunks?: Array<{
    web?: {
      uri?: string;
      title?: string;
      domain?: string;
    };
  }>;
  searchEntryPoint?: unknown;
}

function looksLikeHostname(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(cleaned) && !cleaned.includes(' ')) {
    return cleaned;
  }
  return undefined;
}

export function extractGoogleGroundingSources(
  gm: GoogleGroundingMetadataLike | null | undefined
): { sources: CitedSourceItem[]; queries: string[] } {
  if (!gm) {
    return { sources: [], queries: [] };
  }

  const rawSources: Array<{
    url?: string;
    title?: string;
    domain?: string;
    cited: boolean;
  }> = [];

  if (Array.isArray(gm.groundingChunks)) {
    for (const chunk of gm.groundingChunks) {
      if (chunk?.web?.uri) {
        const uriDomain = extractDomainFromUrl(chunk.web.uri);
        const explicitDomain = chunk.web.domain?.trim() || undefined;
        const resolvedDomain =
          explicitDomain ??
          (uriDomain === 'vertexaisearch.cloud.google.com'
            ? looksLikeHostname(chunk.web.title)
            : undefined);
        rawSources.push({
          url: chunk.web.uri,
          title: chunk.web.title,
          domain: resolvedDomain,
          cited: true,
        });
      }
    }
  }

  const querySet = new Set<string>();
  if (Array.isArray(gm.webSearchQueries)) {
    for (const q of gm.webSearchQueries) {
      const trimmed = q.trim();
      if (trimmed) querySet.add(trimmed);
    }
  }

  return {
    sources: normalizeCitedSources(rawSources),
    queries: Array.from(querySet),
  };
}

export function extractAnthropicCitations(
  contentBlocks: ReadonlyArray<{
    type: string;
    citations?: Array<{
      type?: string;
      url?: string;
      title?: string;
      cited_text?: string;
    }> | null;
    content?: unknown;
  }>
): CitedSourceItem[] {
  const candidates: Array<{
    url?: string;
    title?: string;
    excerpt?: string;
    cited: boolean;
  }> = [];

  for (const block of contentBlocks) {
    if (block.type === 'text' && Array.isArray(block.citations)) {
      for (const c of block.citations) {
        if (c?.url) {
          candidates.push({
            url: c.url,
            title: c.title,
            excerpt: c.cited_text,
            cited: true,
          });
        }
      }
    } else if (
      block.type === 'web_search_tool_result' &&
      Array.isArray(block.content)
    ) {
      for (const entry of block.content) {
        const rec = entry as {
          type?: string;
          url?: string;
          title?: string;
          page_age?: string;
        };
        if (rec?.type === 'web_search_result' && rec.url) {
          candidates.push({
            url: rec.url,
            title: rec.title,
            cited: false,
          });
        }
      }
    }
  }

  return normalizeCitedSources(candidates);
}

export function sanitizeMethodologyNotes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .map((s) => (s.length > 240 ? `${s.slice(0, 237)}...` : s))
    .slice(0, 5);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function isBareDomainUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (parsed.pathname === '' || parsed.pathname === '/') && !parsed.search;
  } catch {
    return true;
  }
}

const INDEX_ARCHIVE_HOSTS = [
  'nsearchives.nseindia.com',
  'archives.nseindia.com',
  'niftyindices.com',
] as const;

const CONSTITUENT_FILE_EXT_REGEX = /\.(?:csv|xlsx|xls)$/i;
const CONSTITUENT_PATH_REGEX =
  /(?:\/content\/indices\/ind_.*list\.csv|\/indexconstituent\/|(?:constituent|index[_-]?members|nifty.*list|sp500.*list))/i;
const CONSTITUENT_SNIPPET_HEADER_REGEX =
  /(?:company\s+name\s*,\s*industry\s*,\s*symbol|series\s*,\s*isin\s+code)/i;

/**
 * Pure classifier identifying official index-constituent CSV/Excel rosters and
 * raw constituent table snippets so they remain visible in portfolio-level
 * "Sources Consulted" without attaching as per-stock evidence chips.
 */
export function isIndexConstituentDirectorySource(source: {
  url: string;
  title?: string | null;
  snippet?: string | null;
}): boolean {
  const snippet = (source.snippet ?? '').trim();
  if (snippet && CONSTITUENT_SNIPPET_HEADER_REGEX.test(snippet)) {
    return true;
  }

  try {
    const parsed = new URL(source.url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    let decodedPath = parsed.pathname;
    try {
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      // Keep raw pathname if percent-encoding is malformed
    }
    const lowerPath = decodedPath.toLowerCase();
    if (!CONSTITUENT_FILE_EXT_REGEX.test(lowerPath)) {
      return false;
    }

    const isArchiveHost = INDEX_ARCHIVE_HOSTS.some(
      (archive) => host === archive || host.endsWith(`.${archive}`)
    );
    if (isArchiveHost || CONSTITUENT_PATH_REGEX.test(lowerPath)) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

export function sanitizeWeightRationale(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
}

/**
 * Sanitizes per-holding `source_urls`:
 * - Strictly allows `http:` / `https:` non-bare-domain URLs.
 * - When `allowedSources` is provided, strictly intersects against captured web-search URLs
 *   from the same run (dropping any hallucinated or ungrounded URL).
 * - Deduplicates and caps at 2 URLs per holding.
 */
export function sanitizeHoldingSourceUrls(
  raw: unknown,
  allowedSources?: ReadonlyArray<{
    url: string;
    title?: string | null;
    excerpt?: string | null;
    snippet?: string | null;
  }> | null
): string[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  let allowedMap: Map<
    string,
    {
      url: string;
      title?: string | null;
      excerpt?: string | null;
      snippet?: string | null;
    }
  > | null = null;
  if (allowedSources !== undefined) {
    allowedMap = new Map();
    if (Array.isArray(allowedSources)) {
      for (const src of allowedSources) {
        if (!src?.url) continue;
        const norm = normalizeSourceUrl(src.url);
        if (norm && !isBareDomainUrl(norm)) {
          allowedMap.set(norm.toLowerCase(), src);
        }
      }
    }
    if (allowedMap.size === 0) return [];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = normalizeSourceUrl(item);
    if (!norm || isBareDomainUrl(norm)) continue;
    const key = norm.toLowerCase();
    const matchedSource = allowedMap?.get(key);
    if (allowedMap && !matchedSource) continue;
    if (
      isIndexConstituentDirectorySource({
        url: norm,
        title: matchedSource?.title ?? null,
        snippet: matchedSource?.snippet ?? matchedSource?.excerpt ?? null,
      })
    ) {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
    if (out.length >= 2) break;
  }
  return out;
}

export function sanitizeExcludedCandidates(
  raw: unknown,
  selectedSymbols?: ReadonlySet<string>
): ExcludedCandidateItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: ExcludedCandidateItem[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { symbol?: unknown; reason?: unknown };
    if (typeof rec.symbol !== 'string' || typeof rec.reason !== 'string') {
      continue;
    }
    const symbol = rec.symbol.trim().toUpperCase().replace(/\.NS$/i, '');
    const reasonRaw = rec.reason.replace(/\s+/g, ' ').trim();
    if (!symbol || !reasonRaw) continue;
    if (selectedSymbols && selectedSymbols.has(symbol)) continue;
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({
      symbol: symbol.slice(0, 30),
      reason:
        reasonRaw.length > 160 ? `${reasonRaw.slice(0, 157)}...` : reasonRaw,
    });
    if (out.length >= 6) break;
  }

  return out.length > 0 ? out : undefined;
}

export function sanitizeLimitations(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const capped =
      cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
    const key = capped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(capped);
    if (out.length >= 4) break;
  }
  return out.length > 0 ? out : undefined;
}
