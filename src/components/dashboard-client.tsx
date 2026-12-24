'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Search,
} from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import { dispatchNavStart } from '@/components/nav-progress';
import { SuggestPromptModal } from '@/components/suggest-prompt-modal';
import {
  formatDisplayDate,
  formatModelLabel,
  formatPortfolioDisplayTitle,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import type { ListPortfoliosResult } from '@/lib/portfolios/service';

type SortField = 'title' | 'itd' | '3m' | '6m' | '1y';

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

function itdPillClass(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) {
    return 'bg-zinc-100 text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800/80 dark:text-zinc-300 dark:ring-zinc-700/80';
  }
  if (value > 0) {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-500/25';
  }
  return 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15 dark:bg-rose-950/50 dark:text-rose-400 dark:ring-rose-500/25';
}

export function DashboardClient({
  initialData,
  initialDbWarning = null,
}: DashboardClientProps) {
  const router = useRouter();
  const [selectedModel, setSelectedModel] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortField, setSortField] = useState<SortField>('itd');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pendingNavSlug, setPendingNavSlug] = useState<string | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const data = initialData;
  const errorMsg = initialDbWarning;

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

  function beginNavigation(slug: string) {
    setPendingNavSlug(slug);
    dispatchNavStart();
  }

  function navigateToPortfolio(slug: string) {
    beginNavigation(slug);
    router.push(`/portfolio/${slug}`);
  }

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  }

  const filterModels = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of data.available_models) {
      const canonical = raw.trim().toLowerCase();
      if (!canonical || seen.has(canonical)) continue;
      seen.add(canonical);
      out.push(canonical);
    }
    return out;
  }, [data.available_models]);

  const visiblePortfolios = useMemo(() => {
    let items = data.portfolios;

    if (selectedModel !== 'ALL') {
      const modelLower = selectedModel.trim().toLowerCase();
      items = items.filter(
        (p) => p.model_id.trim().toLowerCase() === modelLower
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q.length > 0) {
      items = items.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          formatPortfolioDisplayTitle(p.title).toLowerCase().includes(q) ||
          p.prompt_text.toLowerCase().includes(q) ||
          p.model_id.toLowerCase().includes(q) ||
          (p.holding_symbols ?? []).some((sym) =>
            sym.toLowerCase().includes(q)
          )
      );
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    const numCmp = (av: number | null, bv: number | null): number => {
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    };

    return [...items].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'title':
          cmp =
            formatPortfolioDisplayTitle(a.title).localeCompare(
              formatPortfolioDisplayTitle(b.title)
            ) * dir;
          break;
        case '3m':
          cmp = numCmp(a.metrics.return_3m, b.metrics.return_3m);
          break;
        case '6m':
          cmp = numCmp(a.metrics.return_6m, b.metrics.return_6m);
          break;
        case '1y':
          cmp = numCmp(a.metrics.return_1y, b.metrics.return_1y);
          break;
        case 'itd':
        default:
          cmp = numCmp(a.metrics.return_itd, b.metrics.return_itd);
          break;
      }
      return cmp !== 0 ? cmp : b.created_at.localeCompare(a.created_at);
    });
  }, [data.portfolios, selectedModel, searchQuery, sortField, sortDir]);

  const sortIndicator = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="portfolios" />

      <main className="mx-auto max-w-6xl px-4 pt-5 pb-8 sm:px-6 sm:pt-8 sm:pb-10">
        {/* Hero Header & Benchmark Explainer */}
        <header>
          <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
              Which AI models build the best stock portfolios?
            </h1>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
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

        {/* Single Elevated 5-Column Comparison Ledger */}
        <section className="mt-5 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          {/* Toolbar */}
          <div className="flex flex-col gap-2.5 border-b border-zinc-100 px-4 py-3.5 md:flex-row md:items-center md:justify-between md:gap-3 md:px-5 dark:border-zinc-800/80">
            <div
              role="group"
              aria-label="Filter by model"
              className="no-scrollbar inline-flex max-w-full flex-nowrap items-center overflow-x-auto rounded-lg bg-zinc-100 p-0.5 md:flex-wrap dark:bg-zinc-800/80"
            >
              <button
                type="button"
                onClick={() => setSelectedModel('ALL')}
                className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-md px-3 py-1 text-xs transition-all md:min-h-0 md:px-2.5 ${
                  selectedModel === 'ALL'
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                All
              </button>
              {filterModels.map((model) => (
                <button
                  key={model}
                  type="button"
                  onClick={() => setSelectedModel(model)}
                  className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-md px-3 py-1 text-xs transition-all md:min-h-0 md:px-2.5 ${
                    selectedModel === model
                      ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {formatModelLabel(model)}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-auto">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchQuery('');
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Search prompts or tickers..."
                aria-label="Search prompts or tickers"
                className="h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50/50 pr-3 pl-8 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:pr-8 sm:text-sm md:w-64 md:text-xs dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:bg-zinc-950 dark:focus:ring-zinc-400/15"
              />
              {!searchQuery ? (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none hidden rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-400 sm:absolute sm:top-1.5 sm:right-2 sm:inline-flex dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500"
                >
                  /
                </kbd>
              ) : null}
            </div>

            {/* Mobile Sort Control */}
            <div className="flex items-center gap-2 md:hidden">
              <label
                htmlFor="mobile-portfolio-sort"
                className="shrink-0 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400"
              >
                Sort
              </label>
              <select
                id="mobile-portfolio-sort"
                aria-label="Sort portfolios by"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as SortField)}
                className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 text-base text-zinc-950 focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-sm dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-50 dark:focus:border-zinc-400"
              >
                <option value="itd">Since Inception</option>
                <option value="3m">3M Return</option>
                <option value="6m">6M Return</option>
                <option value="1y">1Y Return</option>
                <option value="title">Portfolio Name</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                }
                aria-label={
                  sortDir === 'desc'
                    ? 'Sorted descending. Switch to ascending.'
                    : 'Sorted ascending. Switch to descending.'
                }
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors active:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:active:bg-zinc-900"
              >
                {sortDir === 'desc' ? (
                  <>
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{sortField === 'title' ? 'Z–A' : 'Desc'}</span>
                  </>
                ) : (
                  <>
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{sortField === 'title' ? 'A–Z' : 'Asc'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Mobile Vertically-Aligned Comparison List */}
          <div className="md:hidden">
            {visiblePortfolios.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                No portfolios match the current filters.{' '}
                <Link
                  href="/admin"
                  className="font-medium text-zinc-950 underline underline-offset-4 dark:text-zinc-100"
                >
                  Add one in Admin
                </Link>
                .
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {visiblePortfolios.map((p) => {
                  const displayTitle = formatPortfolioDisplayTitle(p.title);
                  return (
                    <Link
                      key={p.id}
                      href={`/portfolio/${p.slug}`}
                      prefetch={false}
                      onClick={() => beginNavigation(p.slug)}
                      className={`block min-h-[44px] px-4 py-4 transition-colors active:bg-zinc-50 dark:active:bg-zinc-900 ${
                        pendingNavSlug === p.slug ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <span className="line-clamp-2 text-[14px] leading-snug font-medium text-zinc-950 dark:text-zinc-50">
                            {displayTitle}
                          </span>
                          {p.is_demo_seed ? (
                            <span className="mt-0.5 shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80">
                              Demo
                            </span>
                          ) : null}
                        </div>
                        <ChevronRight
                          aria-hidden="true"
                          className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500"
                        />
                      </div>

                      <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {formatModelLabel(p.model_id)} · {p.stocks_count} stocks ·{' '}
                        {formatDisplayDate(p.t0_price_date)}
                      </p>

                      <div className="mt-3 grid grid-cols-4 items-center gap-2">
                        <div className="min-w-0">
                          <span className="block text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                            Inception
                          </span>
                          <span
                            className={`mt-0.5 inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums ${itdPillClass(
                              p.metrics.return_itd
                            )}`}
                          >
                            {formatReturnText(p.metrics.return_itd)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                            3M
                          </span>
                          <span
                            className={`mt-1 block font-mono text-xs tabular-nums ${returnColorClass(
                              p.metrics.return_3m
                            )}`}
                          >
                            {formatReturnText(p.metrics.return_3m)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                            6M
                          </span>
                          <span
                            className={`mt-1 block font-mono text-xs tabular-nums ${returnColorClass(
                              p.metrics.return_6m
                            )}`}
                          >
                            {formatReturnText(p.metrics.return_6m)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                            1Y
                          </span>
                          <span
                            className={`mt-1 block font-mono text-xs tabular-nums ${returnColorClass(
                              p.metrics.return_1y
                            )}`}
                          >
                            {formatReturnText(p.metrics.return_1y)}
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fixed-Layout 5-Column Desktop Table */}
          <div className="hidden md:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-200/70 bg-zinc-50/70 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
                  <th className="w-[48%] min-w-0 py-3 pr-4 pl-5 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('title')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Portfolio {sortIndicator('title')}
                    </button>
                  </th>
                  <th className="w-[16%] px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('itd')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Since Inception {sortIndicator('itd')}
                    </button>
                  </th>
                  <th className="w-[11%] px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('3m')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      3M {sortIndicator('3m')}
                    </button>
                  </th>
                  <th className="w-[11%] px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('6m')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      6M {sortIndicator('6m')}
                    </button>
                  </th>
                  <th className="w-[14%] py-3 pr-10 pl-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('1y')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      1Y {sortIndicator('1y')}
                    </button>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {visiblePortfolios.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-12 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      No portfolios match the current filters.{' '}
                      <Link
                        href="/admin"
                        className="font-medium text-zinc-950 underline underline-offset-4 dark:text-zinc-100"
                      >
                        Add one in Admin
                      </Link>
                      .
                    </td>
                  </tr>
                ) : (
                  visiblePortfolios.map((p) => {
                    const displayTitle = formatPortfolioDisplayTitle(p.title);
                    return (
                      <tr
                        key={p.id}
                        tabIndex={0}
                        onMouseEnter={() =>
                          router.prefetch(`/portfolio/${p.slug}`)
                        }
                        onFocus={() => router.prefetch(`/portfolio/${p.slug}`)}
                        onClick={() => navigateToPortfolio(p.slug)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigateToPortfolio(p.slug);
                          }
                        }}
                        className={`group cursor-pointer transition-colors hover:bg-zinc-50/80 focus-visible:bg-zinc-50/80 focus-visible:outline-none dark:hover:bg-zinc-800/40 dark:focus-visible:bg-zinc-800/40 ${
                          pendingNavSlug === p.slug ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="min-w-0 py-4 pr-4 pl-5">
                          <div className="flex min-w-0 items-center gap-2">
                            <Link
                              href={`/portfolio/${p.slug}`}
                              prefetch={false}
                              title={p.prompt_text}
                              onClick={(e) => {
                                e.stopPropagation();
                                beginNavigation(p.slug);
                              }}
                              className="min-w-0 truncate text-[14px] font-medium text-zinc-950 hover:underline dark:text-zinc-50"
                            >
                              {displayTitle}
                            </Link>
                            {p.is_demo_seed ? (
                              <span className="shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80">
                                Demo
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[12px] text-zinc-500 dark:text-zinc-400">
                            {formatModelLabel(p.model_id)} · {p.stocks_count}{' '}
                            stocks · {formatDisplayDate(p.t0_price_date)}
                          </p>
                        </td>
                        <td className="px-3 py-4 text-right">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[13px] font-medium tabular-nums ${itdPillClass(
                              p.metrics.return_itd
                            )}`}
                          >
                            {formatReturnText(p.metrics.return_itd)}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_3m
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_3m)}
                        </td>
                        <td
                          className={`px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_6m
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_6m)}
                        </td>
                        <td className="py-4 pr-5 pl-3 text-right">
                          <span className="inline-flex items-center justify-end gap-1.5">
                            <span
                              className={`font-mono text-[13px] tabular-nums ${returnColorClass(
                                p.metrics.return_1y
                              )}`}
                            >
                              {formatReturnText(p.metrics.return_1y)}
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition-all group-hover:translate-x-0.5 group-hover:text-zinc-600 dark:text-zinc-600 dark:group-hover:text-zinc-300"
                            />
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <SuggestPromptModal
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
    </div>
  );
}
