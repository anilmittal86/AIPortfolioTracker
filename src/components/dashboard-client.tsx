'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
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

export function DashboardClient({
  initialData,
  initialDbWarning = null,
}: DashboardClientProps) {
  const router = useRouter();
  const [data, setData] = useState<ListPortfoliosResult>(initialData);
  const [selectedModel, setSelectedModel] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortField, setSortField] = useState<SortField>('itd');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [errorMsg, setErrorMsg] = useState<string | null>(initialDbWarning);

  const fetchDashboard = useCallback(
    async (opts?: {
      model?: string;
      search?: string;
      sort?: SortField;
      dir?: 'asc' | 'desc';
    }) => {
      const m = opts?.model ?? selectedModel;
      const q = opts?.search ?? searchQuery;
      const s = opts?.sort ?? sortField;
      const d = opts?.dir ?? sortDir;

      const sp = new URLSearchParams();
      if (m && m !== 'ALL') sp.set('model', m);
      if (q.trim()) sp.set('search', q.trim());
      sp.set('sort', s);
      sp.set('dir', d);

      const res = await fetch(`/api/portfolios?${sp.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setErrorMsg(errBody.error ?? 'Failed to load portfolios.');
        return;
      }
      setErrorMsg(null);
      setData((await res.json()) as ListPortfoliosResult);
    },
    [selectedModel, searchQuery, sortField, sortDir]
  );

  function handleSort(field: SortField) {
    const nextDir =
      sortField === field ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    setSortField(field);
    setSortDir(nextDir);
    void fetchDashboard({ sort: field, dir: nextDir });
  }

  function handleModelFilter(modelId: string) {
    setSelectedModel(modelId);
    void fetchDashboard({ model: modelId });
  }

  function handleSearchChange(val: string) {
    setSearchQuery(val);
    void fetchDashboard({ search: val });
  }

  const sortIndicator = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-[#111111]" />
    ) : (
      <ArrowUp className="h-3 w-3 text-[#111111]" />
    );
  };

  const hasDemoPortfolios = data.portfolios.some((p) => p.is_demo_seed);
  const { nifty500_baseline: nifty } = data;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-5xl px-6 py-12">
        {/* Minimal Header */}
        <header className="flex flex-col gap-5 border-b border-[#EAEAEA] pb-6 md:flex-row md:items-center md:justify-between">
          <h1 className="text-lg font-medium tracking-tight text-[#111111]">
            AI Portfolio Benchmark
          </h1>

          <div className="flex flex-wrap items-center gap-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search prompts..."
                aria-label="Search prompts"
                className="h-8 w-48 rounded border border-[#EAEAEA] bg-white pr-2.5 pl-8 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none sm:w-56"
              />
            </div>

            <nav
              aria-label="Model filter"
              className="flex flex-wrap items-center gap-3 text-xs"
            >
              <button
                type="button"
                onClick={() => handleModelFilter('ALL')}
                className={`transition-colors ${
                  selectedModel === 'ALL'
                    ? 'font-medium text-[#111111] underline underline-offset-4'
                    : 'text-[#6B7280] hover:text-[#111111]'
                }`}
              >
                All
              </button>
              {data.available_models.map((model) => (
                <button
                  key={model}
                  type="button"
                  onClick={() => handleModelFilter(model)}
                  className={`transition-colors ${
                    selectedModel === model
                      ? 'font-medium text-[#111111] underline underline-offset-4'
                      : 'text-[#6B7280] hover:text-[#111111]'
                  }`}
                >
                  {formatModelLabel(model)}
                </button>
              ))}
            </nav>

            <Link
              href="/admin"
              className="text-sm text-[#6B7280] transition-colors hover:text-[#111111]"
            >
              Admin
            </Link>
          </div>
        </header>

        {errorMsg ? (
          <p className="mt-6 border-b border-[#EAEAEA] pb-4 text-xs text-[#B91C1C]">
            {errorMsg}
          </p>
        ) : null}

        {/* Full-Width Comparison Table */}
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#EAEAEA] text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                <th className="py-3 pr-4 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('title')}
                    className="inline-flex items-center gap-1 hover:text-[#111111]"
                  >
                    Portfolio {sortIndicator('title')}
                  </button>
                </th>
                <th className="px-3 py-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('model')}
                    className="inline-flex items-center gap-1 hover:text-[#111111]"
                  >
                    Model {sortIndicator('model')}
                  </button>
                </th>
                <th className="px-3 py-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('inception')}
                    className="inline-flex items-center gap-1 hover:text-[#111111]"
                  >
                    Inception {sortIndicator('inception')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('stocks')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    Stocks {sortIndicator('stocks')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('1m')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    1M {sortIndicator('1m')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('3m')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    3M {sortIndicator('3m')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('6m')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    6M {sortIndicator('6m')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('1y')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    1Y {sortIndicator('1y')}
                  </button>
                </th>
                <th className="py-3 pl-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('itd')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    ITD {sortIndicator('itd')}
                  </button>
                </th>
              </tr>
            </thead>

            <tbody>
              {/* Pinned Nifty 500 Baseline Row */}
              <tr className="border-b border-[#EAEAEA] bg-[#FAFAFA] italic text-[#6B7280]">
                <td className="py-4 pr-4">
                  <span className="font-medium not-italic text-[#111111]">
                    Nifty 500
                  </span>{' '}
                  <span className="font-mono text-xs text-[#9CA3AF]">
                    ^CRSLDX
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-4 text-xs text-[#9CA3AF]">
                  Index
                </td>
                <td className="whitespace-nowrap px-3 py-4 font-mono text-xs tabular-nums text-[#9CA3AF]">
                  —
                </td>
                <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-[#9CA3AF]">
                  —
                </td>
                <td
                  className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                    nifty.return_1m
                  )}`}
                >
                  {formatReturnText(nifty.return_1m)}
                </td>
                <td
                  className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                    nifty.return_3m
                  )}`}
                >
                  {formatReturnText(nifty.return_3m)}
                </td>
                <td
                  className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                    nifty.return_6m
                  )}`}
                >
                  {formatReturnText(nifty.return_6m)}
                </td>
                <td
                  className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                    nifty.return_1y
                  )}`}
                >
                  {formatReturnText(nifty.return_1y)}
                </td>
                <td className="whitespace-nowrap py-4 pl-3 text-right font-mono text-xs tabular-nums text-[#9CA3AF]">
                  —
                </td>
              </tr>

              {data.portfolios.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-12 text-center text-xs text-[#6B7280]"
                  >
                    No portfolios match the current filters.{' '}
                    <Link
                      href="/admin"
                      className="text-[#111111] underline underline-offset-4"
                    >
                      Add one in Admin
                    </Link>
                    .
                  </td>
                </tr>
              ) : (
                data.portfolios.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => router.push(`/portfolio/${p.slug}`)}
                    className="cursor-pointer border-b border-[#EAEAEA] transition-colors hover:bg-[#FAFAFA]"
                  >
                    <td className="max-w-xs py-4 pr-4">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/portfolio/${p.slug}`}
                          onClick={(e) => e.stopPropagation()}
                          className="truncate font-medium text-[#111111]"
                        >
                          {p.title}
                        </Link>
                        {p.is_demo_seed ? (
                          <span className="shrink-0 text-[11px] text-[#9CA3AF]">
                            Demo
                          </span>
                        ) : null}
                      </div>
                      <p
                        className="mt-0.5 truncate text-xs text-[#6B7280]"
                        title={p.prompt_text}
                      >
                        {p.prompt_text}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 text-xs text-[#6B7280]">
                      {formatModelLabel(p.model_id)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 font-mono text-xs tabular-nums text-[#6B7280]">
                      {formatDisplayDate(p.t0_price_date)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-[#111111]">
                      {p.stocks_count}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                        p.metrics.return_1m
                      )}`}
                    >
                      {formatReturnText(p.metrics.return_1m)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                        p.metrics.return_3m
                      )}`}
                    >
                      {formatReturnText(p.metrics.return_3m)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                        p.metrics.return_6m
                      )}`}
                    >
                      {formatReturnText(p.metrics.return_6m)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                        p.metrics.return_1y
                      )}`}
                    >
                      {formatReturnText(p.metrics.return_1y)}
                    </td>
                    <td
                      className={`whitespace-nowrap py-4 pl-3 text-right font-mono text-xs font-medium tabular-nums ${returnColorClass(
                        p.metrics.return_itd
                      )}`}
                    >
                      {formatReturnText(p.metrics.return_itd)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Quiet One-Line Footer */}
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CA3AF]">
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
