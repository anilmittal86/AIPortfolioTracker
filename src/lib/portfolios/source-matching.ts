import type { CitedSourceItem } from '@/db/schema';
import {
  extractDomainFromUrl,
  isBareDomainUrl,
  normalizeSourceUrl,
} from '@/lib/llm/dossier';

export interface MatchedHoldingSource {
  url: string;
  domain: string;
  title: string;
}

export interface HoldingSourceMatchInput {
  holdings: ReadonlyArray<{
    symbol: string;
    company_name: string;
    source_urls?: string[] | null;
  }>;
  sources: ReadonlyArray<CitedSourceItem> | null | undefined;
}

export interface HoldingSourceMatchResult {
  sourcesBySymbol: Record<string, MatchedHoldingSource[]>;
  matchedTickersByUrl: Record<string, string[]>;
}

const GENERIC_COMPANY_SUFFIX_REGEX =
  /(?:^|\s+)(?:limited|ltd\.?|india|industries|technologies|technology|services|financial|holdings|holding|pharmaceuticals|pharma|corporation|corp\.?|incorporated|inc\.?|company|co\.?|enterprises|group|private|pvt\.?|plc|llc)\s*$/i;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripDomainPrefix(val: string | undefined): string {
  return (val ?? '').trim().toLowerCase().replace(/^www\./, '').replace(/\/+$/, '');
}

export function isUsableSourceForMatching(source: CitedSourceItem): boolean {
  const normUrl = normalizeSourceUrl(source.url);
  if (!normUrl) return false;
  if (isBareDomainUrl(normUrl)) return false;

  const domain = stripDomainPrefix(
    source.domain || extractDomainFromUrl(normUrl)
  );
  const title = stripDomainPrefix(source.title);
  const excerpt = stripDomainPrefix(source.excerpt);

  const hasMeaningfulTitle = title.length > 0 && title !== domain;
  const hasMeaningfulExcerpt = excerpt.length > 0 && excerpt !== domain;
  return hasMeaningfulTitle || hasMeaningfulExcerpt;
}

export function extractDistinctiveCompanyName(companyName: string): string {
  let cleaned = companyName
    .replace(/[.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Iteratively strip trailing generic corporate suffixes
  for (let i = 0; i < 4; i++) {
    const next = cleaned.replace(GENERIC_COMPANY_SUFFIX_REGEX, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }

  return cleaned;
}

function sourceMentionsHolding(
  haystack: string,
  symbol: string,
  companyName: string
): boolean {
  const sym = symbol.trim().toUpperCase();
  if (sym) {
    const flags = sym.length <= 3 ? '' : 'i';
    const tickerRegex = new RegExp(
      `(?:^|[^A-Za-z0-9])${escapeRegExp(sym)}(?:[^A-Za-z0-9]|$)`,
      flags
    );
    if (tickerRegex.test(haystack)) {
      return true;
    }
  }

  const distinctiveName = extractDistinctiveCompanyName(companyName);
  if (distinctiveName.length >= 5) {
    const nameRegex = new RegExp(
      `(?:^|[^A-Za-z0-9])${escapeRegExp(distinctiveName)}(?:[^A-Za-z0-9]|$)`,
      'i'
    );
    if (nameRegex.test(haystack)) {
      return true;
    }
  }

  return false;
}

/**
 * Pure deterministic matcher for legacy portfolios where `holding.source_urls` is null/empty.
 * Matches only explicit ticker/company mentions in non-bare-domain saved source titles/snippets.
 */
export function matchHoldingSources(
  input: Pick<HoldingSourceMatchInput, 'holdings' | 'sources'>
): HoldingSourceMatchResult {
  const sourcesBySymbol: Record<string, MatchedHoldingSource[]> = {};
  const matchedTickersByUrl: Record<string, string[]> = {};

  const usableSources = (input.sources ?? [])
    .filter(isUsableSourceForMatching)
    .map((src) => {
      const normUrl = normalizeSourceUrl(src.url)!;
      const domain = src.domain || extractDomainFromUrl(normUrl);
      const title = src.title?.trim() || domain;
      const haystack = `${src.title ?? ''}\n${src.excerpt ?? ''}`;
      return { normUrl, domain, title, haystack };
    });

  for (const h of input.holdings) {
    const sym = h.symbol.trim().toUpperCase();
    const matches: MatchedHoldingSource[] = [];
    const seenUrls = new Set<string>();

    for (const src of usableSources) {
      const key = src.normUrl.toLowerCase();
      if (seenUrls.has(key)) continue;
      if (!sourceMentionsHolding(src.haystack, sym, h.company_name)) continue;

      seenUrls.add(key);
      matches.push({
        url: src.normUrl,
        domain: src.domain,
        title: src.title,
      });

      const list = matchedTickersByUrl[src.normUrl] ?? [];
      if (!list.includes(sym)) {
        list.push(sym);
        matchedTickersByUrl[src.normUrl] = list;
      }

      if (matches.length >= 2) break;
    }

    sourcesBySymbol[sym] = matches;
  }

  return { sourcesBySymbol, matchedTickersByUrl };
}

/**
 * Uses saved `holding.source_urls` when present on a holding; otherwise falls back to
 * deterministic matching against `sources`. Builds one unified reverse `url -> tickers[]` map.
 */
export function resolveHoldingSourcesAndReverseMap(
  input: HoldingSourceMatchInput
): HoldingSourceMatchResult {
  const sourceByNormalizedUrl = new Map<string, CitedSourceItem>();
  for (const src of input.sources ?? []) {
    const norm = normalizeSourceUrl(src.url);
    if (!norm) continue;
    sourceByNormalizedUrl.set(norm.toLowerCase(), { ...src, url: norm });
  }

  const holdingsNeedingFallback = input.holdings.filter(
    (h) => !Array.isArray(h.source_urls) || h.source_urls.length === 0
  );
  const fallbackResult =
    holdingsNeedingFallback.length > 0
      ? matchHoldingSources({
          holdings: holdingsNeedingFallback,
          sources: input.sources,
        })
      : { sourcesBySymbol: {}, matchedTickersByUrl: {} };

  const sourcesBySymbol: Record<string, MatchedHoldingSource[]> = {};
  const matchedTickersByUrl: Record<string, string[]> = {};

  const recordReverse = (url: string, sym: string) => {
    const list = matchedTickersByUrl[url] ?? [];
    if (!list.includes(sym)) {
      list.push(sym);
      matchedTickersByUrl[url] = list;
    }
  };

  for (const h of input.holdings) {
    const sym = h.symbol.trim().toUpperCase();
    if (Array.isArray(h.source_urls) && h.source_urls.length > 0) {
      const explicit: MatchedHoldingSource[] = [];
      const seen = new Set<string>();
      for (const rawUrl of h.source_urls) {
        const norm = normalizeSourceUrl(rawUrl);
        if (!norm || isBareDomainUrl(norm)) continue;
        const key = norm.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        const meta = sourceByNormalizedUrl.get(key);
        const domain = meta?.domain || extractDomainFromUrl(norm);
        const title = meta?.title?.trim() || domain;
        explicit.push({ url: norm, domain, title });
        recordReverse(norm, sym);
        if (explicit.length >= 2) break;
      }
      sourcesBySymbol[sym] = explicit;
    } else {
      const fallback = fallbackResult.sourcesBySymbol[sym] ?? [];
      sourcesBySymbol[sym] = fallback;
      for (const item of fallback) {
        recordReverse(item.url, sym);
      }
    }
  }

  return { sourcesBySymbol, matchedTickersByUrl };
}
