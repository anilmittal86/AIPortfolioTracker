'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, Search } from 'lucide-react';
import type {
  CitedSourceItem,
  ExcludedCandidateItem,
  ReasoningType,
} from '@/db/schema';
import { normalizeSourceUrl, sanitizeDisplayUrl } from '@/lib/llm/dossier';
import {
  formatSourceDisplayTitle,
  sortSourcesByMatchedTickers,
} from '@/lib/portfolios/source-matching';

export const DOSSIER_ROLLOUT_DATE = '31 Dec 2026';
const DOSSIER_ROLLOUT_ISO_MS = Date.parse('2026-12-31T00:00:00.000Z');

export interface PortfolioDossierProps {
  methodologyNotes: string[] | null;
  excludedCandidates?: ExcludedCandidateItem[] | null;
  limitations?: string[] | null;
  reasoningTrace: string | null;
  reasoningType: ReasoningType | null;
  citedSources: CitedSourceItem[] | null;
  searchQueries: string[] | null;
  sourceMatchedTickers?: Record<string, string[]>;
  onSelectTicker?: (symbol: string) => void;
  createdAt?: string;
  generationMode?: string;
}

export function hasDossierContent(props: PortfolioDossierProps): boolean {
  return Boolean(
    (props.methodologyNotes && props.methodologyNotes.length > 0) ||
      (props.excludedCandidates && props.excludedCandidates.length > 0) ||
      (props.limitations && props.limitations.length > 0) ||
      (props.reasoningTrace && props.reasoningTrace.trim().length > 0) ||
      (props.citedSources && props.citedSources.length > 0) ||
      (props.searchQueries && props.searchQueries.length > 0)
  );
}

export function PortfolioDossier({
  methodologyNotes,
  excludedCandidates,
  limitations,
  reasoningTrace,
  reasoningType,
  citedSources,
  searchQueries,
  sourceMatchedTickers,
  onSelectTicker,
  createdAt,
  generationMode,
}: PortfolioDossierProps) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);

  const safeSources = useMemo(() => {
    if (!citedSources || citedSources.length === 0) return [];
    const normalized = citedSources
      .map((src) => {
        const safeUrl = sanitizeDisplayUrl(src.url);
        if (!safeUrl) return null;
        return { ...src, url: safeUrl };
      })
      .filter((s): s is CitedSourceItem => s !== null);
    return sortSourcesByMatchedTickers(normalized, sourceMatchedTickers);
  }, [citedSources, sourceMatchedTickers]);

  const notes = methodologyNotes ?? [];
  const excluded = excludedCandidates ?? [];
  const limitItems = limitations ?? [];
  const queries = searchQueries ?? [];
  const trimmedTrace = reasoningTrace?.trim() ?? '';

  if (
    notes.length === 0 &&
    excluded.length === 0 &&
    limitItems.length === 0 &&
    !trimmedTrace &&
    safeSources.length === 0 &&
    queries.length === 0
  ) {
    const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
    const isPostRollout =
      Number.isFinite(createdMs) && createdMs >= DOSSIER_ROLLOUT_ISO_MS;
    const fallbackMessage =
      generationMode === 'manual_import'
        ? 'Manually imported portfolio — no AI reasoning trace recorded.'
        : isPostRollout
          ? 'No reasoning trace or web sources were recorded for this portfolio.'
          : `Selection reasoning traces and consulted source logs are recorded for portfolios locked after ${DOSSIER_ROLLOUT_DATE}.`;

    return (
      <p
        data-testid="dossier-legacy-fallback"
        className="mt-4 text-xs text-zinc-500 dark:text-zinc-400"
      >
        {fallbackMessage}
      </p>
    );
  }

  const hasLeftColumn =
    notes.length > 0 ||
    excluded.length > 0 ||
    limitItems.length > 0 ||
    Boolean(trimmedTrace) ||
    queries.length > 0;
  const visibleSources = showAllSources
    ? safeSources
    : safeSources.slice(0, 5);
  const hiddenSourcesCount = Math.max(0, safeSources.length - visibleSources.length);
  const uniqueDomainCount = new Set(
    safeSources.map((s) => s.domain.trim().toLowerCase()).filter(Boolean)
  ).size;

  const traceBadgeLabel =
    reasoningType === 'raw'
      ? 'Raw Reasoning Trace'
      : reasoningType === 'summary'
        ? 'Model Reasoning Summary'
        : 'Reasoning Notes';

  return (
    <section
      aria-label="Model selection dossier"
      className="mt-6 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
    >
      <div className="border-b border-zinc-200/70 bg-zinc-50/60 px-4 py-3 sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/90">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400">
          Model Selection Dossier
        </h2>
      </div>

      <div className="grid grid-cols-1 divide-y divide-zinc-100 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-zinc-800/80">
        {/* Left column: Methodology + Reasoning Trace + Queries */}
        {hasLeftColumn ? (
          <div
            className={`space-y-4 p-4 sm:p-5 ${
              safeSources.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
            }`}
          >
          {notes.length > 0 ? (
            <div>
              <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                Selection Methodology
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                {notes.map((note, idx) => (
                  <li key={`${idx}-${note.slice(0, 16)}`}>{note}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {excluded.length > 0 ? (
            <div
              className={
                notes.length > 0
                  ? 'border-t border-zinc-100 pt-4 dark:border-zinc-800/70'
                  : ''
              }
            >
              <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                Considered &amp; Excluded
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                {excluded.map((item) => (
                  <li key={item.symbol}>
                    <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                      {item.symbol}
                    </span>{' '}
                    — {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {limitItems.length > 0 ? (
            <div
              className={
                notes.length > 0 || excluded.length > 0
                  ? 'border-t border-zinc-100 pt-4 dark:border-zinc-800/70'
                  : ''
              }
            >
              <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                Verification &amp; Data Limits
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                {limitItems.map((limitText, idx) => (
                  <li key={`${idx}-${limitText.slice(0, 16)}`}>{limitText}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {trimmedTrace ? (
            <div
              className={
                notes.length > 0 || excluded.length > 0 || limitItems.length > 0
                  ? 'border-t border-zinc-100 pt-4 dark:border-zinc-800/70'
                  : ''
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={traceOpen}
                  onClick={() => setTraceOpen((v) => !v)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:text-zinc-700 sm:min-h-0 dark:text-zinc-100 dark:hover:text-zinc-300"
                >
                  <span>Reasoning Trace</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 ${
                      traceOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <span className="rounded bg-zinc-100 px-2 py-0.5 text-[10.5px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700/80">
                  {traceBadgeLabel}
                </span>
              </div>

              {traceOpen ? (
                <div className="mt-2.5 max-h-80 overflow-y-auto rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300">
                  {trimmedTrace}
                </div>
              ) : (
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Expand to read the captured{' '}
                  {reasoningType === 'raw' ? 'raw reasoning trace' : 'reasoning summary'}{' '}
                  ({trimmedTrace.length.toLocaleString('en-IN')} chars).
                </p>
              )}
            </div>
          ) : null}

          {queries.length > 0 ? (
            <div
              className={
                notes.length > 0 ||
                excluded.length > 0 ||
                limitItems.length > 0 ||
                trimmedTrace
                  ? 'border-t border-zinc-100 pt-4 dark:border-zinc-800/70'
                  : ''
              }
            >
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                Web Search Queries ({queries.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {queries.map((q, idx) => (
                  <span
                    key={`${idx}-${q}`}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200/80 bg-zinc-50/80 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300"
                  >
                    <Search aria-hidden="true" className="h-2.5 w-2.5 shrink-0 text-zinc-400" />
                    <span className="max-w-[260px] truncate">{q}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          </div>
        ) : null}

        {/* Right column: Sources Consulted */}
        {safeSources.length > 0 ? (
          <div
            className={`p-4 sm:p-5 ${
              hasLeftColumn ? 'lg:col-span-5' : 'lg:col-span-12'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={sourcesOpen}
                onClick={() => setSourcesOpen((v) => !v)}
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:text-zinc-700 sm:min-h-0 dark:text-zinc-100 dark:hover:text-zinc-300"
              >
                <span>Sources Consulted ({safeSources.length})</span>
                <ChevronDown
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 ${
                    sourcesOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {!sourcesOpen ? (
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Expand to inspect {safeSources.length} consulted source
                {safeSources.length === 1 ? '' : 's'} across{' '}
                {uniqueDomainCount} domain{uniqueDomainCount === 1 ? '' : 's'}.
              </p>
            ) : (
              <>
                <ul className="mt-2.5 space-y-2.5">
                  {visibleSources.map((src) => {
                    const normKey = normalizeSourceUrl(src.url) ?? src.url;
                    const matchedTickers =
                      sourceMatchedTickers?.[normKey] ??
                      sourceMatchedTickers?.[src.url] ??
                      [];

                    return (
                      <li
                        key={src.url}
                        className="rounded-lg border border-zinc-200/70 bg-zinc-50/50 p-2.5 dark:border-zinc-800/80 dark:bg-zinc-950/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                            {src.domain}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                              src.cited
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-500/25'
                                : 'bg-zinc-100 text-zinc-600 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80'
                            }`}
                          >
                            {src.cited ? 'Cited' : 'Consulted'}
                          </span>
                        </div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 flex max-w-full items-start gap-1 text-xs font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
                        >
                          <span className="line-clamp-2 break-words">
                            {formatSourceDisplayTitle(src)}
                          </span>
                          <ExternalLink
                            aria-hidden="true"
                            className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400"
                          />
                        </a>
                        {src.excerpt ? (
                          <p className="mt-1 block line-clamp-2 break-words text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                            {src.excerpt}
                          </p>
                        ) : null}
                        {matchedTickers.length > 0 ? (
                          <div className="mt-2 flex w-full flex-wrap items-center gap-1.5">
                            {matchedTickers.map((sym) => (
                              <button
                                key={sym}
                                type="button"
                                onClick={() => onSelectTicker?.(sym)}
                                className="rounded border border-zinc-200/80 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-500 dark:hover:text-zinc-50"
                              >
                                {sym}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>

                {hiddenSourcesCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllSources(true)}
                    className="mt-2.5 text-xs font-medium text-zinc-600 underline underline-offset-4 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Show all {safeSources.length} sources
                  </button>
                ) : safeSources.length > 5 && showAllSources ? (
                  <button
                    type="button"
                    onClick={() => setShowAllSources(false)}
                    className="mt-2.5 text-xs font-medium text-zinc-600 underline underline-offset-4 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Show fewer sources
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
