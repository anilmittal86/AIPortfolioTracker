'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Search } from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import {
  formatDisplayDate,
  formatModelLabel,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import type { ListPortfoliosResult } from '@/lib/portfolios/service';

type SortField =
  | 'title'
  | 'model'
  | 'inception'
  | 'stocks'
  | '1m'
  | '3m'
  | '6m'
  | '1y'
  | 'itd';

interface DashboardClientProps {
  initialData: ListPortfoliosResult;
  initialDbWarning?: string | null;
}

function isPromptDuplicateOfTitle(title: string, promptText: string): boolean {
  const t = title.trim().toLowerCase();
  const p = promptText.trim().toLowerCase();
  if (!p) return true;
  return p === t || p.startsWith(t);
}

function itdPillClass(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) {
    return 'bg-zinc-100 text-zinc-600 ring-1 ring-inset ring-zinc-200/80';
  }
  if (value > 0) {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15';
  }
  return 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15';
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
  const [slowNavSlug, setSlowNavSlug] = useState<string | null>(null);

  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  function beginNavigation(slug: string) {
    setPendingNavSlug(slug);
    if (navTimerRef.current) clearTimeout(navTimerRef.current);
    navTimerRef.current = setTimeout(() => {
      setSlowNavSlug(slug);
    }, 150);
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

  const visiblePortfolios = useMemo(() => {
    let items = data.portfolios;

    if (selectedModel !== 'ALL') {
      const modelLower = selectedModel.toLowerCase();
      items = items.filter((p) => p.model_id.toLowerCase() === modelLower);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q.length > 0) {
      items = items.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.prompt_text.toLowerCase().includes(q) ||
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
          cmp = a.title.localeCompare(b.title) * dir;
          break;
        case 'model':
          cmp = a.model_id.localeCompare(b.model_id) * dir;
          break;
        case 'inception':
          cmp = a.t0_price_date.localeCompare(b.t0_price_date) * dir;
          break;
        case 'stocks':
          cmp = (a.stocks_count - b.stocks_count) * dir;
          break;
        case '1m':
          cmp = numCmp(a.metrics.return_1m, b.metrics.return_1m);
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
      <ArrowDown className="h-3 w-3 text-zinc-900" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900" />
    );
  };

  const hasDemoPortfolios = visiblePortfolios.some((p) => p.is_demo_seed);
  const { nifty500_baseline: nifty } = data;

  const benchmarkStats = [
    { label: '1M', value: nifty.return_1m },
    { label: '3M', value: nifty.return_3m },
    { label: '6M', value: nifty.return_6m },
    { label: '1Y', value: nifty.return_1y },
  ];

  return (
    <div className="min-h-screen bg-[#F9F9FB] text-zinc-950">
      <AppNav active="portfolios" />

      <main className="mx-auto max-w-6xl px-6 py-10">
        {/* Page Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-zinc-950">
              Portfolios
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              Forward-tracked NSE equity baskets locked at inception.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200/80 bg-white px-3 py-1 text-xs text-zinc-600 shadow-2xs">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-500"
            />
            <span className="font-mono tabular-nums">
              EOD {formatDisplayDate(data.latest_eod_date)}
            </span>
          </div>
        </header>

        {errorMsg ? (
          <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-xs text-rose-700">
            {errorMsg}
          </div>
        ) : null}

        {/* Dedicated Nifty 500 Baseline Card */}
        <section
          aria-label="Nifty 500 market baseline"
          className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200/80 bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)]"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-medium text-zinc-950">
              Nifty 500
            </span>
            <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-xs text-zinc-600 ring-1 ring-inset ring-zinc-200/80">
              ^CRSLDX
            </span>
            <span className="text-xs text-zinc-400">Market Baseline</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            {benchmarkStats.map((stat) => (
              <div key={stat.label} className="flex items-baseline gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                  {stat.label}
                </span>
                <span
                  className={`font-mono text-[13px] font-medium tabular-nums ${returnColorClass(
                    stat.value
                  )}`}
                >
                  {formatReturnText(stat.value)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Elevated Leaderboard Sheet */}
        <section className="mt-5 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)]">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5">
            <div
              role="group"
              aria-label="Filter by model"
              className="inline-flex flex-wrap items-center rounded-lg bg-zinc-100 p-0.5"
            >
              <button
                type="button"
                onClick={() => setSelectedModel('ALL')}
                className={`rounded-md px-2.5 py-1 text-xs transition-all ${
                  selectedModel === 'ALL'
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-900'
                }`}
              >
                All
              </button>
              {data.available_models.map((model) => (
                <button
                  key={model}
                  type="button"
                  onClick={() => setSelectedModel(model)}
                  className={`rounded-md px-2.5 py-1 text-xs transition-all ${
                    selectedModel === model
                      ? 'bg-white font-medium text-zinc-950 shadow-2xs'
                      : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  {formatModelLabel(model)}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-400" />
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
                className="h-8 w-64 rounded-lg border border-zinc-200 bg-zinc-50/50 pr-8 pl-8 text-xs text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 focus:outline-none"
              />
              {!searchQuery ? (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1.5 right-2 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-400"
                >
                  /
                </kbd>
              ) : null}
            </div>
          </div>

          {/* Comparison Table */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-200/70 bg-zinc-50/70 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
                  <th className="sticky left-0 z-10 min-w-[320px] max-w-lg bg-zinc-50/95 py-3 pr-4 pl-5 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('title')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950"
                    >
                      Portfolio {sortIndicator('title')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('model')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950"
                    >
                      Model {sortIndicator('model')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('inception')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950"
                    >
                      Inception {sortIndicator('inception')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('stocks')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      Stocks {sortIndicator('stocks')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('1m')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      1M {sortIndicator('1m')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('3m')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      3M {sortIndicator('3m')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('6m')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      6M {sortIndicator('6m')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('1y')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      1Y {sortIndicator('1y')}
                    </button>
                  </th>
                  <th className="py-3 pr-5 pl-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('itd')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950"
                    >
                      ITD {sortIndicator('itd')}
                    </button>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-zinc-100">
                {visiblePortfolios.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-5 py-12 text-center text-xs text-zinc-500"
                    >
                      No portfolios match the current filters.{' '}
                      <Link
                        href="/admin"
                        className="font-medium text-zinc-950 underline underline-offset-4"
                      >
                        Add one in Admin
                      </Link>
                      .
                    </td>
                  </tr>
                ) : (
                  visiblePortfolios.map((p) => {
                    const showPrompt = !isPromptDuplicateOfTitle(
                      p.title,
                      p.prompt_text
                    );
                    return (
                      <tr
                        key={p.id}
                        tabIndex={0}
                        onClick={() => navigateToPortfolio(p.slug)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigateToPortfolio(p.slug);
                          }
                        }}
                        className={`group cursor-pointer transition-colors hover:bg-zinc-50/80 focus-visible:bg-zinc-50/80 focus-visible:outline-none ${
                          pendingNavSlug === p.slug ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="sticky left-0 z-10 min-w-[320px] max-w-lg bg-white py-4 pr-4 pl-5 transition-colors group-hover:bg-zinc-50/80 group-focus-visible:bg-zinc-50/80">
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/portfolio/${p.slug}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                beginNavigation(p.slug);
                              }}
                              className="truncate font-medium text-zinc-950 hover:underline"
                            >
                              {p.title}
                            </Link>
                            {p.is_demo_seed ? (
                              <span className="shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80">
                                Demo
                              </span>
                            ) : null}
                            {slowNavSlug === p.slug ? (
                              <span className="shrink-0 text-[11px] text-zinc-400">
                                Navigating...
                              </span>
                            ) : null}
                          </div>
                          {showPrompt ? (
                            <p
                              className="mt-0.5 truncate text-xs text-zinc-500"
                              title={p.prompt_text}
                            >
                              {p.prompt_text}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-4">
                          <span className="inline-flex items-center rounded-md bg-zinc-100/80 px-2 py-0.5 text-xs font-medium text-zinc-700 ring-1 ring-inset ring-zinc-200/60">
                            {formatModelLabel(p.model_id)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-4 font-mono text-xs tabular-nums text-zinc-500">
                          {formatDisplayDate(p.t0_price_date)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-zinc-900">
                          {p.stocks_count}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_1m
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_1m)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_3m
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_3m)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_6m
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_6m)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-4 text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                            p.metrics.return_1y
                          )}`}
                        >
                          {formatReturnText(p.metrics.return_1y)}
                        </td>
                        <td className="whitespace-nowrap py-4 pr-5 pl-3 text-right">
                          <span className="inline-flex items-center justify-end gap-2">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[13px] font-medium tabular-nums ${itdPillClass(
                                p.metrics.return_itd
                              )}`}
                            >
                              {formatReturnText(p.metrics.return_itd)}
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className="h-3.5 w-3.5 text-zinc-300 transition-all group-hover:translate-x-0.5 group-hover:text-zinc-600"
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

        {/* Quiet Footer */}
        <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-mono tabular-nums">
            Prices updated: {formatDisplayDate(data.latest_eod_date)}
          </span>
          {hasDemoPortfolios ? (
            <span>Rows labeled Demo use seeded demo prices.</span>
          ) : null}
        </footer>
      </main>
    </div>
  );
}
