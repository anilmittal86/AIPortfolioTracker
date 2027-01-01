'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import { dispatchNavStart } from '@/components/nav-progress';
import { SuggestPromptModal } from '@/components/suggest-prompt-modal';
import {
  formatDisplayDate,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import { getModelProviderMeta } from '@/lib/llm/display';
import {
  getMarketConfig,
  type MarketCode,
} from '@/lib/markets/registry';
import type {
  ListPortfoliosResult,
  PortfolioSummaryItem,
  PromptGroupSummaryItem,
} from '@/lib/portfolios/service';
import {
  computeGroupDateStats,
  isLockedRecently,
} from '@/lib/prompt-groups/helpers';

type GroupSortOption = 'best_return' | 'most_models' | 'newest';
type ReturnDisplayMode = 'absolute' | 'benchmark';
type MarketFilterValue = 'ALL' | MarketCode;

interface DashboardClientProps {
  initialData: ListPortfoliosResult;
  initialDbWarning?: string | null;
  isUserSignedIn?: boolean;
}

const BENCHMARK_STEPS = [
  {
    step: '01',
    title: 'Prompted',
    description:
      'Frontier AI models receive identical investment criteria and select NSE or US equities.',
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

export function DashboardClient({
  initialData,
  initialDbWarning = null,
  isUserSignedIn = false,
}: DashboardClientProps) {
  const [marketFilter, setMarketFilter] = useState<MarketFilterValue>('ALL');
  const [universeFilter, setUniverseFilter] = useState<string>('ALL');
  const [returnMode, setReturnMode] = useState<ReturnDisplayMode>('absolute');
  const [groupSort, setGroupSort] = useState<GroupSortOption>('most_models');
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

  const data = initialData;
  const errorMsg = initialDbWarning;

  useEffect(() => {
    setClientNowMs(Date.now());
  }, []);

  const availableUniversesForMarket = useMemo(() => {
    const set = new Set<string>();
    for (const g of data.prompt_groups ?? []) {
      const gMarket = g.market ?? 'IN';
      if (marketFilter !== 'ALL' && gMarket !== marketFilter) continue;
      if (g.universe_label) set.add(g.universe_label);
    }
    return Array.from(set).sort();
  }, [data.prompt_groups, marketFilter]);

  useEffect(() => {
    if (
      universeFilter !== 'ALL' &&
      !availableUniversesForMarket.includes(universeFilter)
    ) {
      setUniverseFilter('ALL');
    }
  }, [universeFilter, availableUniversesForMarket]);

  const relativeToggleLabel =
    marketFilter === 'IN'
      ? 'vs. Nifty 500'
      : marketFilter === 'US'
        ? 'vs. S&P 500'
        : 'vs. Benchmark';

  const pickMetric = (
    row: PortfolioSummaryItem,
    window: 'itd' | '3m' | '6m' | '1y'
  ): number | null => {
    if (returnMode === 'benchmark') {
      if (window === 'itd') return row.alphaSinceInceptionPct;
      if (window === '3m') return row.alpha3mPct;
      if (window === '6m') return row.alpha6mPct;
      return row.alpha1yPct;
    }
    if (window === 'itd') return row.sinceInceptionPct;
    if (window === '3m') return row.return3mPct;
    if (window === '6m') return row.return6mPct;
    return row.return1yPct;
  };

  const visibleGroups = useMemo(() => {
    const out: Array<{
      group: PromptGroupSummaryItem;
      rows: PortfolioSummaryItem[];
      bestMetric: number | null;
      visibleMaxStartDate: string;
      visibleLatestCreatedAt: string;
    }> = [];

    for (const group of data.prompt_groups ?? []) {
      const gMarket = group.market ?? 'IN';
      if (marketFilter !== 'ALL' && gMarket !== marketFilter) continue;
      if (
        universeFilter !== 'ALL' &&
        (group.universe_label ?? '') !== universeFilter
      ) {
        continue;
      }
      const rows = group.portfolios;
      if (rows.length === 0) continue;

      const sortedRows = [...rows].sort((a, b) => {
        const av =
          returnMode === 'benchmark'
            ? a.alphaSinceInceptionPct
            : a.sinceInceptionPct;
        const bv =
          returnMode === 'benchmark'
            ? b.alphaSinceInceptionPct
            : b.sinceInceptionPct;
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
        const v =
          returnMode === 'benchmark'
            ? r.alphaSinceInceptionPct
            : r.sinceInceptionPct;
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
  }, [data.prompt_groups, groupSort, marketFilter, universeFilter, returnMode]);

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
              <Link
                href={isUserSignedIn ? '/dashboard' : '/auth/sign-in?next=/dashboard'}
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-full bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 sm:min-h-0 sm:py-1 dark:bg-zinc-100 dark:text-zinc-950"
              >
                Build Your Own Portfolio
              </Link>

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
            Claude, Gemini) build India (NSE) &amp; US equity portfolios from
            identical prompts, lock them at launch-day closing prices, and are
            tracked forward—zero backtesting, zero post-launch edits. Click any
            portfolio to inspect its prompt and holdings.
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
                    Raw AI outputs are verified against active NSE/US end-of-day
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

        {/* Two-Tier Quiet Bar Controls */}
        <section
          aria-label="Leaderboard controls"
          className="mt-5 space-y-2.5 border-b border-zinc-200/80 pb-3 dark:border-zinc-800/80"
        >
          {/* Tier 1: Market segmented selector + Universe dropdown */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Filter by market"
              className="inline-flex h-9 items-center rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'IN', label: 'India' },
                  { id: 'US', label: 'US' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={marketFilter === opt.id}
                  onClick={() => setMarketFilter(opt.id)}
                  className={`inline-flex h-full min-h-[30px] items-center rounded-md px-3 text-xs font-medium transition-colors ${
                    marketFilter === opt.id
                      ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {availableUniversesForMarket.length > 0 ? (
              <div className="relative">
                <select
                  aria-label="Filter by universe"
                  value={universeFilter}
                  onChange={(e) => setUniverseFilter(e.target.value)}
                  className={`h-9 appearance-none rounded-lg border bg-white pr-7 pl-3 text-base transition-colors focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-xs dark:bg-zinc-900 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15 ${
                    universeFilter !== 'ALL'
                      ? 'border-zinc-900 font-medium text-zinc-950 dark:border-zinc-300 dark:text-zinc-50'
                      : 'border-zinc-200/80 text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <option value="ALL">Universe: All</option>
                  {availableUniversesForMarket.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                />
              </div>
            ) : null}
          </div>

          {/* Tier 2: Return Mode toggle + Sort + Collapse */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Return display mode"
              className="inline-flex h-8 items-center rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <button
                type="button"
                aria-pressed={returnMode === 'absolute'}
                onClick={() => setReturnMode('absolute')}
                className={`inline-flex h-full items-center rounded-md px-2.5 text-xs transition-colors ${
                  returnMode === 'absolute'
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                Absolute
              </button>
              <button
                type="button"
                aria-pressed={returnMode === 'benchmark'}
                onClick={() => setReturnMode('benchmark')}
                className={`inline-flex h-full items-center rounded-md px-2.5 text-xs transition-colors ${
                  returnMode === 'benchmark'
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {relativeToggleLabel}
              </button>
            </div>

            <div className="flex items-center gap-2">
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
                    className="h-3.5 w-px bg-zinc-200 dark:bg-zinc-800"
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
        </section>

        {/* Sticky Shared Column Header Bar (Desktop) */}
        {visibleGroups.length > 0 ? (
          <div
            aria-hidden="true"
            className="sticky top-14 z-20 mt-3 hidden rounded-lg border border-zinc-200/80 bg-[#F9F9FB]/95 px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 backdrop-blur-md sm:block dark:border-zinc-800/80 dark:bg-zinc-950/90 dark:text-zinc-400"
          >
            <div className={DESKTOP_GRID_COLS}>
              <div>Model &amp; Start Date</div>
              <div className="text-right">Since Inception</div>
              <div className="text-right">3M</div>
              <div className="text-right">6M</div>
              <div className="text-right">1Y</div>
              <div />
            </div>
          </div>
        ) : null}

        {/* Grouped Prompt Cards */}
        {visibleGroups.length === 0 ? (
          <div className="mt-3 rounded-xl border border-zinc-200/80 bg-white px-5 py-12 text-center text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none">
            {marketFilter !== 'ALL' || universeFilter !== 'ALL' ? (
              <>
                No published prompt groups match the selected filters.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMarketFilter('ALL');
                    setUniverseFilter('ALL');
                  }}
                  className="font-medium text-zinc-950 underline underline-offset-4 dark:text-zinc-100"
                >
                  Show all markets
                </button>
                .
              </>
            ) : (
              <>
                No prompt groups yet.{' '}
                <Link
                  href="/admin"
                  className="font-medium text-zinc-950 underline underline-offset-4 dark:text-zinc-100"
                >
                  Add one in Admin
                </Link>
                .
              </>
            )}
          </div>
        ) : (
          <div className="mt-2.5 space-y-3">
            {visibleGroups.map(
              ({ group, rows }) => {
                const isCollapsed = collapsedGroupIds.has(group.id);
                const isPromptOpen = openPromptGroupIds.has(group.id);
                const isBearish = group.polarity === 'bearish_watchlist';
                const modelCountLabel = `${rows.length} model${rows.length === 1 ? '' : 's'}`;
                const marketLabel = getMarketConfig(group.market).label;
                const metaParts = [
                  modelCountLabel,
                  marketLabel,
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

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          <span>{metaParts.join(' · ')}</span>
                          {group.is_community ? (
                            <span className="inline-flex items-center gap-1 font-sans">
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                                Community
                              </span>
                              {group.author_display_name ? (
                                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                  by {group.author_display_name}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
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
                            const metricVal = pickMetric(p, 'itd');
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
                            const vItd = pickMetric(p, 'itd');
                            const v3m = pickMetric(p, '3m');
                            const v6m = pickMetric(p, '6m');
                            const v1y = pickMetric(p, '1y');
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
