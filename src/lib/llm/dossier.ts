import type { CitedSourceItem, ReasoningType } from '@/db/schema';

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

  const rawParts: string[] = [];
  const summaryParts: string[] = [];

  for (const block of details) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'reasoning.encrypted') {
      continue;
    }
    if (block.type === 'reasoning.text' && typeof block.text === 'string') {
      rawParts.push(block.text);
    } else if (
      block.type === 'reasoning.summary' &&
      typeof block.summary === 'string'
    ) {
      summaryParts.push(block.summary);
    }
  }

  const rawJoined = rawParts.join('').trim();
  if (rawJoined.length > 0) {
    return { reasoningTrace: rawJoined, reasoningType: 'raw' };
  }

  const summaryJoined = summaryParts.join('').trim();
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
        rawSources.push({
          url: chunk.web.uri,
          title: chunk.web.title,
          domain: chunk.web.domain,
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
