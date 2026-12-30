'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import { dispatchNavStart } from '@/components/nav-progress';
import { SuggestPromptModal } from '@/components/suggest-prompt-modal';
import {
  formatDisplayDate,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import {
  formatDisplayModelName,
  getModelProviderMeta,
  normalizeModelFilterKey,
} from '@/lib/llm/display';
import type {
  ListPortfoliosResult,
  PortfolioSummaryItem,
  PromptGroupSummaryItem,
} from '@/lib/portfolios/service';
import {
  computeGroupDateStats,
  isLockedRecently,
} from '@/lib/prompt-groups/helpers';

type ReturnMode = 'absolute' | 'alpha';
type GroupSortOption = 'best_return' | 'most_models' | 'newest';
type MobileWindowKey = 'itd' | '3m' | '6m' | '1y';

interface DashboardClientProps {
  initialData: ListPortfoliosResult;
  initialDbWarning?: string | null;
}

const BENCHMARK_STEPS = [
  {
    step: '01',
    title: 'Prompted',
    description:
      'Frontier AI models receive identical investment criteria and select NSE equities.',
  },
  {
    step: '02',
    title: 'Locked',
    description:
      'Tickers and weights freeze at real closing prices so results cannot be cherry-picked.',
  },
  {
    step: '03',
    title: 'Tracked Live',
    description:
      'Updated daily at market close; 3M, 6M, and 1Y returns fill in as portfolios age.',
  },
] as const;

const STANDARD_UNIVERSE_ORDER = [
  'Nifty 500',
  'Nifty Smallcap 250',
  'Nifty Midcap 150',
  'Nifty 100',
  'Multi-Cap',
] as const;

// Shared fixed-width CSS Grid template applied identically to column header and every model row
const DESKTOP_GRID_COLS =
  'grid grid-cols-[minmax(0,2.4fr)_minmax(112px,0.85fr)_minmax(72px,0.55fr)_minmax(72px,0.55fr)_minmax(72px,0.55fr)_24px] items-center gap-x-3';

function returnPillClass(
  value: number | null,
  isBearishWatchlist: boolean
): string {
  if (isBearishWatchlist) {
    return 'bg-zinc-100 text-zinc-700 ring-1 ring-inset ring-zinc-300/80 dark:bg-zinc-800/90 dark:text-zinc-200 dark:ring-zinc-700';
  }
  if (value === null || !Number.isFinite(value) || value === 0) {
    return 'bg-zinc-100 text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800/80 dark:text-zinc-300 dark:ring-zinc-700/80';
  }
  if (value > 0) {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-500/25';
  }
  return 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15 dark:bg-rose-950/50 dark:text-rose-400 dark:ring-rose-500/25';
}

function cellColorClass(
  value: number | null,
  isBearishWatchlist: boolean
): string {
  if (isBearishWatchlist) {
    if (value === null || !Number.isFinite(value)) {
      return 'text-zinc-400 dark:text-zinc-500';
    }
    return 'text-zinc-700 dark:text-zinc-300';
  }
  return returnColorClass(value);
}

function getPortfolioMetric(
  p: PortfolioSummaryItem,
  windowKey: MobileWindowKey,
  mode: ReturnMode
): number | null {
  if (mode === 'alpha') {
    switch (windowKey) {
      case '3m':
        return p.alpha3mPct;
      case '6m':
        return p.alpha6mPct;
      case '1y':
        return p.alpha1yPct;
      case 'itd':
      default:
        return p.alphaSinceInceptionPct;
    }
  }
  switch (windowKey) {
    case '3m':
      return p.return3mPct;
    case '6m':
      return p.return6mPct;
    case '1y':
      return p.return1yPct;
    case 'itd':
    default:
      return p.sinceInceptionPct;
  }
}

export function DashboardClient({
  initialData,
  initialDbWarning = null,
}: DashboardClientProps) {
  const [selectedModel, setSelectedModel] = useState<string>('ALL');
  const [selectedUniverse, setSelectedUniverse] = useState<string>('ALL');
  const [returnMode, setReturnMode] = useState<ReturnMode>('absolute');
  const [groupSort, setGroupSort] = useState<GroupSortOption>('most_models');
  const [mobileWindow, setMobileWindow] = useState<MobileWindowKey>('itd');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pendingNavSlug, setPendingNavSlug] = useState<string | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    () => new Set()
  );
  const [openPromptGroupIds, setOpenPromptGroupIds] = useState<Set<string>>(
    () => new Set()
  );
  const [clientNowMs, setClientNowMs] = useState<number | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const data = initialData;
  const errorMsg = initialDbWarning;

  useEffect(() => {
    setClientNowMs(Date.now());
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== '/') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const universeOptions = useMemo(() => {
    const present = new Set<string>(data.available_universes ?? []);
    const ordered: string[] = [];
    for (const u of STANDARD_UNIVERSE_ORDER) {
      if (present.has(u)) {
        ordered.push(u);
        present.delete(u);
      }
    }
    for (const extra of Array.from(present).sort()) {
      ordered.push(extra);
    }
    return ordered;
  }, [data.available_universes]);

  const modelOptions = useMemo(() => {
    if (data.available_model_options && data.available_model_options.length > 0) {
      return data.available_model_options;
    }
    const map = new Map<string, { id: string; label: string; count: number }>();
    for (const p of data.portfolios) {
      const id = normalizeModelFilterKey(p.model_id);
      if (!id) continue;
      const hit = map.get(id);
      if (hit) hit.count += 1;
      else {
        map.set(id, {
          id,
          label: p.display_model_name ?? formatDisplayModelName(p.model_id),
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (a.label ?? '').localeCompare(b.label ?? '')
    );
  }, [data.available_model_options, data.portfolios]);

  const visibleGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: Array<{
      group: PromptGroupSummaryItem;
      rows: PortfolioSummaryItem[];
      bestMetric: number | null;
      hasMixedVisibleDates: boolean;
      visibleMaxStartDate: string;
      visibleLatestCreatedAt: string;
    }> = [];

    for (const group of data.prompt_groups ?? []) {
      if (
        selectedUniverse !== 'ALL' &&
        (group.universe_label ?? '') !== selectedUniverse
      ) {
        continue;
      }

      const groupTextMatch =
        q.length === 0 ||
        group.display_title.toLowerCase().includes(q) ||
        group.canonical_prompt.toLowerCase().includes(q) ||
        (group.universe_label ?? '').toLowerCase().includes(q);

      const rows = group.portfolios.filter((p) => {
        if (selectedModel !== 'ALL') {
          const modelKey = normalizeModelFilterKey(p.model_id);
          if (modelKey !== selectedModel) return false;
        }
        if (q.length === 0 || groupTextMatch) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.prompt_text.toLowerCase().includes(q) ||
          (p.display_model_name ?? formatDisplayModelName(p.model_id))
            .toLowerCase()
            .includes(q) ||
          p.model_id.toLowerCase().includes(q) ||
          (p.holding_symbols ?? []).some((sym) =>
            sym.toLowerCase().includes(q)
          )
        );
      });

      if (rows.length === 0) continue;

      const sortedRows = [...rows].sort((a, b) => {
        const av = getPortfolioMetric(a, 'itd', returnMode);
        const bv = getPortfolioMetric(b, 'itd', returnMode);
        if (av === null && bv === null) {
          if (a.t0_price_date !== b.t0_price_date) {
            return b.t0_price_date.localeCompare(a.t0_price_date);
          }
          return b.created_at.localeCompare(a.created_at);
        }
        if (av === null) return 1;
        if (bv === null) return -1;
        if (bv !== av) return bv - av;
        if (a.t0_price_date !== b.t0_price_date) {
          return b.t0_price_date.localeCompare(a.t0_price_date);
        }
        return b.created_at.localeCompare(a.created_at);
      });

      const bestMetric = sortedRows.reduce<number | null>((best, r) => {
        const v = getPortfolioMetric(r, 'itd', returnMode);
        if (v === null) return best;
        if (best === null || v > best) return v;
        return best;
      }, null);

      const dateStats = computeGroupDateStats(
        sortedRows.map((r) => r.t0_price_date)
      );
      const visibleLatestCreatedAt =
        sortedRows
          .map((r) => r.created_at)
          .sort()
          .at(-1) ?? '';

      out.push({
        group,
        rows: sortedRows,
        bestMetric,
        hasMixedVisibleDates: dateStats.hasMixedStartDates,
        visibleMaxStartDate: dateStats.maxStartDate ?? '',
        visibleLatestCreatedAt,
      });
    }

    out.sort((a, b) => {
      if (groupSort === 'best_return') {
        const av = a.bestMetric;
        const bv = b.bestMetric;
        if (av === null && bv === null) {
          return b.visibleMaxStartDate.localeCompare(a.visibleMaxStartDate);
        }
        if (av === null) return 1;
        if (bv === null) return -1;
        if (bv !== av) return bv - av;
        return b.rows.length - a.rows.length;
      }

      if (groupSort === 'newest') {
        const dateCmp = b.visibleMaxStartDate.localeCompare(
          a.visibleMaxStartDate
        );
        if (dateCmp !== 0) return dateCmp;
        return b.visibleLatestCreatedAt.localeCompare(a.visibleLatestCreatedAt);
      }

      // Default: multi-model comparison groups first, then recent activity / model count
      const multiCmp = Number(b.rows.length > 1) - Number(a.rows.length > 1);
      if (multiCmp !== 0) return multiCmp;
      const dateCmp = b.visibleMaxStartDate.localeCompare(
        a.visibleMaxStartDate
      );
      if (dateCmp !== 0) return dateCmp;
      if (b.rows.length !== a.rows.length) return b.rows.length - a.rows.length;
      return b.visibleLatestCreatedAt.localeCompare(a.visibleLatestCreatedAt);
    });

    return out;
  }, [
    data.prompt_groups,
    selectedUniverse,
    selectedModel,
    searchQuery,
    returnMode,
    groupSort,
  ]);

  const allExpanded =
    visibleGroups.length > 0 &&
    visibleGroups.every((g) => !collapsedGroupIds.has(g.group.id));

  function toggleGroupCollapsed(groupId: string) {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function toggleAllGroups() {
    if (allExpanded) {
      setCollapsedGroupIds(new Set(visibleGroups.map((g) => g.group.id)));
    } else {
      setCollapsedGroupIds(new Set());
    }
  }

  function togglePromptOpen(groupId: string) {
    setOpenPromptGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function beginNavigation(slug: string) {
    setPendingNavSlug(slug);
    dispatchNavStart();
  }

  const totalVisiblePortfolios = visibleGroups.reduce(
    (sum, g) => sum + g.rows.length,
    0
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    selectedModel !== 'ALL' ||
    selectedUniverse !== 'ALL';

  const activeModelLabel =
    selectedModel === 'ALL'
      ? null
      : (modelOptions.find((m) => m.id === selectedModel)?.label ??
        formatDisplayModelName(selectedModel));

  function clearAllFilters() {
    setSearchQuery('');
    setSelectedModel('ALL');
    setSelectedUniverse('ALL');
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="portfolios" />

      <main className="mx-auto max-w-6xl px-4 pt-5 pb-10 sm:px-6 sm:pt-8 sm:pb-12">
        {/* Hero Header & Benchmark Explainer */}
        <header>
          <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
              Which AI models build the best stock portfolios?
            </h1>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSuggestOpen(true)}
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-full border border-zinc-200/80 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 shadow-2xs transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:min-h-0 sm:py-1 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:text-zinc-50"
              >
                Suggest a Prompt
              </button>

              <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-zinc-200/80 bg-white px-3 py-1 text-xs text-zinc-600 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                />
                <span className="font-mono tabular-nums">
                  EOD {formatDisplayDate(data.latest_eod_date)}
                </span>
              </div>
            </div>
          </div>

          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            A live test of real-world AI capability. Frontier models (ChatGPT,
            Claude, Gemini) build NSE stock portfolios from identical prompts,
            lock them at launch-day closing prices, and are tracked forward—zero
            backtesting, zero post-launch edits. Click any portfolio to inspect
            its prompt and holdings.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {BENCHMARK_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/50"
              >
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {item.step}
                  </span>
                  <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                    {item.title}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-snug text-zinc-600 dark:text-zinc-400">
                  {item.description}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-3">
            <button
              type="button"
              aria-expanded={methodologyOpen}
              aria-controls="benchmark-methodology-panel"
              onClick={() => setMethodologyOpen((prev) => !prev)}
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <span>How this benchmark works</span>
              <ChevronDown
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                  methodologyOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {methodologyOpen ? (
              <div
                id="benchmark-methodology-panel"
                className="mt-2 rounded-lg border border-zinc-200/80 bg-white px-4 py-3 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800/80 dark:bg-zinc-900/70 dark:text-zinc-400"
              >
                <ul className="list-disc space-y-1.5 pl-4">
                  <li>
                    <span className="font-medium text-zinc-900 dark:text-zinc-200">
                      Why live markets:
                    </span>{' '}
                    Unlike static AI benchmarks that can leak into training
                    data, forward market returns test real-world reasoning under
                    uncertainty.
                  </li>
                  <li>
                    <span className="font-medium text-zinc-900 dark:text-zinc-200">
                      Validation &amp; lock:
                    </span>{' '}
                    Raw AI outputs are verified against active NSE end-of-day
                    data before locking; any invalid or delisted tickers are
                    dropped and remaining weights normalized to 100%.
                  </li>
                  <li>
                    <span className="font-medium text-zinc-900 dark:text-zinc-200">
                      Why{' '}
                      <code className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                        3M
                      </code>{' '}
                      /{' '}
                      <code className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                        6M
                      </code>{' '}
                      /{' '}
                      <code className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                        1Y
                      </code>{' '}
                      show{' '}
                      <code className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                        —
                      </code>
                      :
                    </span>{' '}
                    Horizon returns remain blank until a portfolio has been live
                    for that full period.
                  </li>
                  <li>
                    <span className="font-medium text-zinc-900 dark:text-zinc-200">
                      Staging &amp; publication:
                    </span>{' '}
                    Prompt cohorts are published once multi-model runs are
                    assembled; single-model or in-progress cohorts may remain
                    hidden in staging, and visibility is based on cohort
                    completeness rather than post-hoc returns.
                  </li>
                  <li>
                    <span className="font-medium text-zinc-900 dark:text-zinc-200">
                      Disclaimer:
                    </span>{' '}
                    Published strictly for empirical AI benchmarking and
                    research; not financial or investment advice.
                  </li>
                </ul>
              </div>
            ) : null}
          </div>
        </header>

        {errorMsg ? (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}

        {/* Two-Tier Quiet Filter & View Control Bar */}
        <section aria-label="Leaderboard filters" className="mt-5">
          {/* Tier 1 — Primary Data Filters (uniform h-9 desktop / h-11 mobile) */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1 sm:min-w-[260px]">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    if (searchQuery) {
                      setSearchQuery('');
                    } else {
                      e.currentTarget.blur();
                    }
                  }
                }}
                placeholder="Search prompts, models, or tickers..."
                aria-label="Search prompts, models, or tickers"
                className="h-11 w-full rounded-lg border border-zinc-200 bg-white pr-9 pl-9 text-base text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-[13px] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-900 dark:focus:ring-zinc-400/15 [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:h-6 sm:w-6 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none hidden rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-400 sm:absolute sm:top-1/2 sm:right-2.5 sm:inline-flex sm:-translate-y-1/2 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500"
                >
                  /
                </kbd>
              )}
            </div>

            <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:items-center">
              <div className="relative min-w-0">
                <select
                  aria-label="Filter by model"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className={`h-11 w-full appearance-none truncate rounded-lg border pr-8 pl-3 text-base transition-colors focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:w-auto sm:max-w-[240px] sm:text-xs dark:focus:ring-zinc-400/15 ${
                    selectedModel !== 'ALL'
                      ? 'border-zinc-400 bg-zinc-50 font-medium text-zinc-950 focus:border-zinc-900 dark:border-zinc-500 dark:bg-zinc-800 dark:text-zinc-50 dark:focus:border-zinc-400 dark:focus:bg-zinc-800'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 focus:border-zinc-900 focus:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:focus:border-zinc-500 dark:focus:bg-zinc-900'
                  }`}
                >
                  <option value="ALL">Model: All</option>
                  {modelOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} ({opt.count})
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                />
              </div>

              <div className="relative min-w-0">
                <select
                  aria-label="Filter by universe"
                  value={selectedUniverse}
                  onChange={(e) => setSelectedUniverse(e.target.value)}
                  className={`h-11 w-full appearance-none truncate rounded-lg border pr-8 pl-3 text-base transition-colors focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:w-auto sm:max-w-[210px] sm:text-xs dark:focus:ring-zinc-400/15 ${
                    selectedUniverse !== 'ALL'
                      ? 'border-zinc-400 bg-zinc-50 font-medium text-zinc-950 focus:border-zinc-900 dark:border-zinc-500 dark:bg-zinc-800 dark:text-zinc-50 dark:focus:border-zinc-400 dark:focus:bg-zinc-800'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 focus:border-zinc-900 focus:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:focus:border-zinc-500 dark:focus:bg-zinc-900'
                  }`}
                >
                  <option value="ALL">Universe: All</option>
                  {universeOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                />
              </div>
            </div>
          </div>

          {/* Tier 2 — Status & View-Mode Sub-Bar (secondary controls + hairline divider) */}
          <div className="mt-2.5 flex flex-col gap-2.5 border-b border-zinc-200/80 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800/80">
            {/* Left: Result count + active filter chips + Reset */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
              <p className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {visibleGroups.length} prompt group
                {visibleGroups.length === 1 ? '' : 's'} ·{' '}
                {totalVisiblePortfolios} portfolio
                {totalVisiblePortfolios === 1 ? '' : 's'}
              </p>

              {activeModelLabel ? (
                <button
                  type="button"
                  onClick={() => setSelectedModel('ALL')}
                  aria-label={`Remove model filter ${activeModelLabel}`}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:border-zinc-600"
                >
                  <span className="max-w-[140px] truncate">
                    {activeModelLabel}
                  </span>
                  <X aria-hidden="true" className="h-3 w-3 shrink-0" />
                </button>
              ) : null}

              {selectedUniverse !== 'ALL' ? (
                <button
                  type="button"
                  onClick={() => setSelectedUniverse('ALL')}
                  aria-label={`Remove universe filter ${selectedUniverse}`}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:border-zinc-600"
                >
                  <span>{selectedUniverse}</span>
                  <X aria-hidden="true" className="h-3 w-3 shrink-0" />
                </button>
              ) : null}

              {searchQuery.trim().length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Remove search filter"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 font-mono text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:border-zinc-600"
                >
                  <span className="max-w-[120px] truncate">
                    &ldquo;{searchQuery.trim()}&rdquo;
                  </span>
                  <X aria-hidden="true" className="h-3 w-3 shrink-0" />
                </button>
              ) : null}

              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex h-6 items-center px-1 text-xs font-medium text-zinc-500 underline underline-offset-4 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Reset
                </button>
              ) : null}
            </div>

            {/* Right: Pure view-mode controls (stable right edge — no horizontal shift) */}
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
              {/* Row A on mobile: Return Mode + Mobile Window switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                <div
                  role="group"
                  aria-label="Return display mode"
                  className="inline-flex h-9 items-center rounded-lg bg-zinc-100 p-0.5 sm:h-8 dark:bg-zinc-800/80"
                >
                  <button
                    type="button"
                    aria-pressed={returnMode === 'absolute'}
                    onClick={() => setReturnMode('absolute')}
                    className={`inline-flex h-8 items-center whitespace-nowrap rounded-md px-2.5 text-xs transition-all sm:h-7 ${
                      returnMode === 'absolute'
                        ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    Absolute
                  </button>
                  <button
                    type="button"
                    aria-pressed={returnMode === 'alpha'}
                    onClick={() => setReturnMode('alpha')}
                    className={`inline-flex h-8 items-center whitespace-nowrap rounded-md px-2.5 text-xs transition-all sm:h-7 ${
                      returnMode === 'alpha'
                        ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    vs. Nifty 500
                  </button>
                </div>

                {/* Mobile Window Switcher (< 640px) */}
                <div
                  role="group"
                  aria-label="Return window"
                  className="inline-flex h-9 items-center rounded-lg bg-zinc-100 p-0.5 sm:hidden dark:bg-zinc-800/80"
                >
                  {(
                    [
                      { key: 'itd', label: 'ITD' },
                      { key: '3m', label: '3M' },
                      { key: '6m', label: '6M' },
                      { key: '1y', label: '1Y' },
                    ] as const
                  ).map((w) => (
                    <button
                      key={w.key}
                      type="button"
                      aria-label={w.key === 'itd' ? 'Inception' : w.label}
                      aria-pressed={mobileWindow === w.key}
                      onClick={() => setMobileWindow(w.key)}
                      className={`inline-flex h-8 items-center rounded-md px-2 text-xs transition-all ${
                        mobileWindow === w.key
                          ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row B on mobile / inline on desktop: Ghost Sort + divider + Collapse/Expand */}
              <div className="flex items-center justify-between gap-2 sm:justify-end sm:gap-2">
                <div className="relative">
                  <select
                    aria-label="Sort prompt groups"
                    value={groupSort}
                    onChange={(e) =>
                      setGroupSort(e.target.value as GroupSortOption)
                    }
                    className="h-8 appearance-none rounded-lg border border-transparent bg-transparent pr-6 pl-2 text-base font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 focus:border-zinc-300 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-xs dark:text-zinc-300 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-50 dark:focus:border-zinc-700 dark:focus:bg-zinc-900 dark:focus:ring-zinc-400/15"
                  >
                    <option value="most_models">Sort: Most Models</option>
                    <option value="best_return">Sort: Best Return</option>
                    <option value="newest">Sort: Newest</option>
                  </select>
                  <ChevronDown
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 right-1.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                  />
                </div>

                {visibleGroups.length > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="hidden h-3.5 w-px bg-zinc-200 sm:block dark:bg-zinc-800"
                    />
                    <button
                      type="button"
                      onClick={toggleAllGroups}
                      className="inline-flex h-8 items-center whitespace-nowrap rounded-lg px-2 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
                    >
                      {allExpanded ? 'Collapse all' : 'Expand all'}
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {returnMode === 'alpha' ? (
            <p className="mt-2 px-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Excess return vs. Nifty 500 (^CRSLDX) over each portfolio&apos;s
              exact window
            </p>
          ) : null}
        </section>

        {/* Sticky Shared Column Header Bar (Desktop) */}
        {visibleGroups.length > 0 ? (
          <div
            aria-hidden="true"
            className="sticky top-14 z-20 mt-3 hidden rounded-lg border border-zinc-200/80 bg-[#F9F9FB]/95 px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 backdrop-blur-md sm:block dark:border-zinc-800/80 dark:bg-zinc-950/90 dark:text-zinc-400"
          >
            <div className={DESKTOP_GRID_COLS}>
              <div>Model &amp; Start Date</div>
              <div className="text-right">
                {returnMode === 'alpha' ? (
                  <>
                    Inception <span className="normal-case">α</span>
                  </>
                ) : (
                  'Since Inception'
                )}
              </div>
              <div className="text-right">
                {returnMode === 'alpha' ? (
                  <>
                    3M <span className="normal-case">α</span>
                  </>
                ) : (
                  '3M'
                )}
              </div>
              <div className="text-right">
                {returnMode === 'alpha' ? (
                  <>
                    6M <span className="normal-case">α</span>
                  </>
                ) : (
                  '6M'
                )}
              </div>
              <div className="text-right">
                {returnMode === 'alpha' ? (
                  <>
                    1Y <span className="normal-case">α</span>
                  </>
                ) : (
                  '1Y'
                )}
              </div>
              <div />
            </div>
          </div>
        ) : null}

        {/* Grouped Prompt Cards */}
        {visibleGroups.length === 0 ? (
          <div className="mt-3 rounded-xl border border-zinc-200/80 bg-white px-5 py-12 text-center text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none">
            No prompt groups match the current filters.{' '}
            <Link
              href="/admin"
              className="font-medium text-zinc-950 underline underline-offset-4 dark:text-zinc-100"
            >
              Add one in Admin
            </Link>
            .
          </div>
        ) : (
          <div className="mt-2.5 space-y-3">
            {visibleGroups.map(
              ({ group, rows, hasMixedVisibleDates }) => {
                const isCollapsed = collapsedGroupIds.has(group.id);
                const isPromptOpen = openPromptGroupIds.has(group.id);
                const isBearish = group.polarity === 'bearish_watchlist';
                const modelCountLabel =
                  selectedModel === 'ALL'
                    ? `${rows.length} model${rows.length === 1 ? '' : 's'}`
                    : `${rows.length} of ${group.model_count} model${group.model_count === 1 ? '' : 's'}`;
                const metaParts = [
                  modelCountLabel,
                  group.universe_label,
                  group.target_stock_count
                    ? `${group.target_stock_count} stocks`
                    : null,
                ].filter(Boolean);

                return (
                  <section
                    key={group.id}
                    aria-label={group.display_title}
                    className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
                  >
                    {/* Prompt Group Header — sibling buttons only, never nested */}
                    <div className="flex flex-col gap-2 border-b border-zinc-100 bg-zinc-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 dark:border-zinc-800/80 dark:bg-zinc-900/80">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroupCollapsed(group.id)}
                        className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left focus:outline-none focus-visible:underline"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-zinc-950 sm:text-[15px] dark:text-zinc-50">
                            {group.display_title}
                          </h2>

                          {hasMixedVisibleDates ? (
                            <span
                              title="Portfolios in this group started on different dates. Raw Since Inception spans different windows — toggle vs. Nifty 500 or compare 3M/6M/1Y for apples-to-apples context."
                              className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25"
                            >
                              <AlertTriangle
                                aria-hidden="true"
                                className="h-3 w-3 shrink-0"
                              />
                              <span>Mixed start dates</span>
                            </span>
                          ) : null}

                          {isBearish ? (
                            <span
                              title="Bearish Watchlist: negative returns indicate the flagged stocks declined."
                              className="inline-flex items-center gap-1 rounded-md bg-zinc-200/70 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-800 ring-1 ring-inset ring-zinc-300/80 dark:bg-zinc-800 dark:text-zinc-200 dark:ring-zinc-700"
                            >
                              <ShieldAlert
                                aria-hidden="true"
                                className="h-3 w-3 shrink-0"
                              />
                              <span>Bearish Watchlist</span>
                            </span>
                          ) : null}
                        </div>

                        <p className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          {metaParts.join(' · ')}
                        </p>
                      </button>

                      <div className="flex shrink-0 items-center justify-end gap-2">
                        <button
                          type="button"
                          aria-expanded={isPromptOpen}
                          onClick={() => togglePromptOpen(group.id)}
                          className="inline-flex min-h-[36px] items-center rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:min-h-0 dark:border-zinc-700/80 dark:bg-zinc-950/60 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-zinc-50"
                        >
                          {isPromptOpen ? 'Hide prompt' : 'View prompt'}
                        </button>

                        <button
                          type="button"
                          aria-label={
                            isCollapsed
                              ? `Expand ${group.display_title}`
                              : `Collapse ${group.display_title}`
                          }
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleGroupCollapsed(group.id)}
                          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 sm:min-h-[28px] sm:min-w-[28px] dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <ChevronDown
                            aria-hidden="true"
                            className={`h-4 w-4 transition-transform duration-150 ${
                              isCollapsed ? '-rotate-90' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {/* Inline Verbatim Prompt Disclosure */}
                    {isPromptOpen ? (
                      <div className="border-b border-zinc-100 bg-[#FAFAFA] px-4 py-3 text-xs leading-relaxed text-zinc-700 sm:px-5 dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:text-zinc-300">
                        <span className="mb-1 block font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                          Verbatim Prompt
                        </span>
                        <p className="whitespace-pre-wrap">
                          {group.canonical_prompt}
                        </p>
                      </div>
                    ) : null}

                    {/* Model Rows */}
                    {!isCollapsed ? (
                      <>
                        {/* Mobile Compact Rows (< 640px) */}
                        <div className="divide-y divide-zinc-100 sm:hidden dark:divide-zinc-800/70">
                          {rows.map((p) => {
                            const providerMeta = getModelProviderMeta(
                              p.model_id,
                              p.model_provider
                            );
                            const metricVal = getPortfolioMetric(
                              p,
                              mobileWindow,
                              returnMode
                            );
                            const isNew =
                              clientNowMs !== null &&
                              isLockedRecently(p.created_at, clientNowMs);

                            return (
                              <Link
                                key={p.id}
                                href={`/portfolio/${p.slug}`}
                                prefetch={false}
                                onClick={() => beginNavigation(p.slug)}
                                className={`flex min-h-[56px] items-center justify-between gap-3 px-4 py-3 transition-colors active:bg-zinc-50 dark:active:bg-zinc-800/50 ${
                                  pendingNavSlug === p.slug ? 'opacity-60' : ''
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span
                                      title={providerMeta.label}
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                                    />
                                    <span className="truncate text-[13.5px] font-medium text-zinc-950 dark:text-zinc-50">
                                      {p.display_model_name}
                                    </span>
                                    {isNew ? (
                                      <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-500/30">
                                        New
                                      </span>
                                    ) : null}
                                    {p.is_demo_seed ? (
                                      <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80">
                                        Demo
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                                    {formatDisplayDate(p.t0_price_date)}
                                  </p>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span
                                    title={
                                      isBearish
                                        ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                                        : undefined
                                    }
                                    className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${returnPillClass(
                                      metricVal,
                                      isBearish
                                    )}`}
                                  >
                                    {formatReturnText(metricVal)}
                                  </span>
                                  <ChevronRight
                                    aria-hidden="true"
                                    className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500"
                                  />
                                </div>
                              </Link>
                            );
                          })}
                        </div>

                        {/* Desktop Aligned Grid Rows (>= 640px) */}
                        <div className="hidden divide-y divide-zinc-100 sm:block dark:divide-zinc-800/70">
                          {rows.map((p) => {
                            const providerMeta = getModelProviderMeta(
                              p.model_id,
                              p.model_provider
                            );
                            const vItd = getPortfolioMetric(
                              p,
                              'itd',
                              returnMode
                            );
                            const v3m = getPortfolioMetric(
                              p,
                              '3m',
                              returnMode
                            );
                            const v6m = getPortfolioMetric(
                              p,
                              '6m',
                              returnMode
                            );
                            const v1y = getPortfolioMetric(
                              p,
                              '1y',
                              returnMode
                            );
                            const isNew =
                              clientNowMs !== null &&
                              isLockedRecently(p.created_at, clientNowMs);

                            return (
                              <Link
                                key={p.id}
                                href={`/portfolio/${p.slug}`}
                                prefetch={false}
                                onClick={() => beginNavigation(p.slug)}
                                className={`group block px-5 py-3.5 transition-colors hover:bg-zinc-50/80 focus-visible:bg-zinc-50/80 focus-visible:outline-none dark:hover:bg-zinc-800/40 dark:focus-visible:bg-zinc-800/40 ${
                                  pendingNavSlug === p.slug ? 'opacity-60' : ''
                                }`}
                              >
                                <div className={DESKTOP_GRID_COLS}>
                                  <div className="min-w-0">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span
                                        title={providerMeta.label}
                                        aria-hidden="true"
                                        className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                                      />
                                      <span className="truncate text-[13.5px] font-medium text-zinc-950 group-hover:underline dark:text-zinc-50">
                                        {p.display_model_name}
                                      </span>
                                      <span className="hidden shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 lg:inline-block dark:bg-zinc-800 dark:text-zinc-400">
                                        {providerMeta.label}
                                      </span>
                                      {isNew ? (
                                        <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-500/30">
                                          New
                                        </span>
                                      ) : null}
                                      {p.is_demo_seed ? (
                                        <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80">
                                          Demo
                                        </span>
                                      ) : null}
                                    </div>
                                    <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                                      Started {formatDisplayDate(p.t0_price_date)}
                                    </p>
                                  </div>

                                  <div className="text-right">
                                    <span
                                      title={
                                        isBearish
                                          ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                                          : returnMode === 'alpha' &&
                                              p.benchmarkSinceInceptionPct !==
                                                null
                                            ? `Portfolio ${formatReturnText(p.sinceInceptionPct)} vs Nifty 500 ${formatReturnText(p.benchmarkSinceInceptionPct)}`
                                            : undefined
                                      }
                                      className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[13px] font-medium tabular-nums ${returnPillClass(
                                        vItd,
                                        isBearish
                                      )}`}
                                    >
                                      {formatReturnText(vItd)}
                                    </span>
                                  </div>

                                  <div
                                    title={
                                      isBearish
                                        ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                                        : undefined
                                    }
                                    className={`text-right font-mono text-[13px] tabular-nums ${cellColorClass(
                                      v3m,
                                      isBearish
                                    )}`}
                                  >
                                    {formatReturnText(v3m)}
                                  </div>

                                  <div
                                    title={
                                      isBearish
                                        ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                                        : undefined
                                    }
                                    className={`text-right font-mono text-[13px] tabular-nums ${cellColorClass(
                                      v6m,
                                      isBearish
                                    )}`}
                                  >
                                    {formatReturnText(v6m)}
                                  </div>

                                  <div
                                    title={
                                      isBearish
                                        ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                                        : undefined
                                    }
                                    className={`text-right font-mono text-[13px] tabular-nums ${cellColorClass(
                                      v1y,
                                      isBearish
                                    )}`}
                                  >
                                    {formatReturnText(v1y)}
                                  </div>

                                  <div className="flex justify-end">
                                    <ChevronRight
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition-all group-hover:translate-x-0.5 group-hover:text-zinc-600 dark:text-zinc-600 dark:group-hover:text-zinc-300"
                                    />
                                  </div>
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      </>
                    ) : null}
                  </section>
                );
              }
            )}
          </div>
        )}
      </main>

      <SuggestPromptModal
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
    </div>
  );
}
