'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  formatDisplayDate,
  formatModelLabel,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import type { PortfolioDetailResponse } from '@/lib/portfolios/service';

type HoldingSortKey =
  | 'symbol'
  | 'company_name'
  | 'weight_pct'
  | 'entry_price'
  | 'latest_price'
  | 'stock_return_pct';

export function PortfolioDetailClient({
  detail,
}: {
  detail: PortfolioDetailResponse;
}) {
  const [sortKey, setSortKey] = useState<HoldingSortKey>('weight_pct');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopyPrompt() {
    try {
      await navigator.clipboard.writeText(detail.portfolio.prompt_text);
      setCopiedPrompt(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedPrompt(false);
      }, 1500);
    } catch {
      // Ignore clipboard permission denials cleanly
    }
  }

  function toggleSort(key: HoldingSortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  const sortedHoldings = useMemo(() => {
    const copy = [...detail.holdings];
    const dir = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      if (sortKey === 'company_name') {
        return a.company_name.localeCompare(b.company_name) * dir;
      }
      return (a[sortKey] - b[sortKey]) * dir;
    });
    return copy;
  }, [detail.holdings, sortKey, sortDir]);

  const sortIndicator = (key: HoldingSortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-[#111111]" />
    ) : (
      <ArrowUp className="h-3 w-3 text-[#111111]" />
    );
  };

  const { portfolio, metrics } = detail;
  const totalWeightPct = useMemo(
    () => detail.holdings.reduce((sum, h) => sum + h.weight_pct, 0),
    [detail.holdings]
  );

  const returnStrip: Array<{
    label: string;
    value: number | null;
    benchmarkValue: number | null;
  }> = [
    { label: '1M', value: metrics.return_1m, benchmarkValue: metrics.benchmark_1m },
    { label: '3M', value: metrics.return_3m, benchmarkValue: metrics.benchmark_3m },
    { label: '6M', value: metrics.return_6m, benchmarkValue: metrics.benchmark_6m },
    { label: '1Y', value: metrics.return_1y, benchmarkValue: metrics.benchmark_1y },
    {
      label: 'ITD',
      value: metrics.return_itd,
      benchmarkValue: metrics.benchmark_itd,
    },
  ];

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-5xl px-6 py-12">
        {/* Top Back Link */}
        <Link
          href="/"
          className="inline-block text-xs text-[#6B7280] transition-colors hover:text-[#111111]"
        >
          ← Back to comparison
        </Link>

        {/* Header Block */}
        <header className="mt-6">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-xl font-medium tracking-tight text-[#111111]">
              {portfolio.title}
            </h1>
            {portfolio.is_demo_seed ? (
              <span className="text-xs text-[#9CA3AF]">Demo</span>
            ) : null}
          </div>
          <p className="mt-1.5 font-mono text-xs tabular-nums text-[#6B7280]">
            Model: {formatModelLabel(portfolio.model_id)} · Inception:{' '}
            {formatDisplayDate(portfolio.t0_price_date)} ·{' '}
            {detail.holdings.length} Stocks · Prices as of{' '}
            {formatDisplayDate(metrics.as_of_date)}
          </p>
        </header>

        {/* Prompt Box */}
        <section className="mt-6 flex items-start justify-between gap-4 rounded border border-[#EAEAEA] bg-[#FAFAFA] px-5 py-4">
          <p className="text-sm leading-relaxed text-[#111111]">
            {portfolio.prompt_text}
          </p>
          <button
            type="button"
            onClick={handleCopyPrompt}
            aria-label="Copy prompt"
            title="Copy prompt"
            className="shrink-0 text-xs text-[#6B7280] transition-colors hover:text-[#111111]"
          >
            {copiedPrompt ? 'Copied' : 'Copy'}
          </button>
        </section>

        {/* 5-Column Return Strip */}
        <section className="mt-8 grid grid-cols-2 gap-6 border-y border-[#EAEAEA] py-6 sm:grid-cols-5">
          {returnStrip.map((stat) => (
            <div key={stat.label}>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                {stat.label}
              </p>
              <p
                className={`mt-1.5 font-mono text-2xl font-medium tabular-nums ${returnColorClass(
                  stat.value
                )}`}
              >
                {formatReturnText(stat.value)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-[#9CA3AF]">
                Nifty 500: {formatReturnText(stat.benchmarkValue)}
              </p>
            </div>
          ))}
        </section>

        {/* Holdings Table */}
        <section className="mt-8 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#EAEAEA] text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
                <th className="py-3 pr-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('symbol')}
                    className="inline-flex items-center gap-1 hover:text-[#111111]"
                  >
                    Ticker {sortIndicator('symbol')}
                  </button>
                </th>
                <th className="px-3 py-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('company_name')}
                    className="inline-flex items-center gap-1 hover:text-[#111111]"
                  >
                    Company {sortIndicator('company_name')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('weight_pct')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    Weight {sortIndicator('weight_pct')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('entry_price')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    Entry Close {sortIndicator('entry_price')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('latest_price')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    Latest Close {sortIndicator('latest_price')}
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('stock_return_pct')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[#111111]"
                  >
                    Return {sortIndicator('stock_return_pct')}
                  </button>
                </th>
                <th className="py-3 pl-3 text-left font-medium">Rationale</th>
              </tr>
            </thead>
            <tbody>
              {sortedHoldings.map((h) => (
                <tr
                  key={h.symbol}
                  className="border-b border-[#EAEAEA] transition-colors hover:bg-[#FAFAFA]"
                >
                  <td className="whitespace-nowrap py-4 pr-3 font-mono text-xs font-medium text-[#111111]">
                    {h.symbol}
                  </td>
                  <td
                    title={h.company_name}
                    className="max-w-[180px] truncate px-3 py-4 text-xs text-[#111111]"
                  >
                    {h.company_name}
                  </td>
                  <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-[#6B7280]">
                    {h.weight_pct.toFixed(2)}%
                  </td>
                  <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-[#6B7280]">
                    {h.entry_price.toFixed(2)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-[#111111]">
                    {h.latest_price.toFixed(2)}
                  </td>
                  <td
                    className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums ${returnColorClass(
                      h.stock_return_pct
                    )}`}
                  >
                    {formatReturnText(h.stock_return_pct)}
                  </td>
                  <td className="max-w-md py-4 pl-3 text-xs leading-relaxed text-[#6B7280]">
                    {h.rationale}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#EAEAEA] bg-[#FAFAFA] text-xs font-medium text-[#111111]">
                <td className="whitespace-nowrap py-3.5 pr-3 font-mono">
                  Total
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 font-mono tabular-nums text-[#6B7280]">
                  {detail.holdings.length} Stocks
                </td>
                <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono tabular-nums">
                  {totalWeightPct.toFixed(2)}%
                </td>
                <td colSpan={4} className="py-3.5 pl-3" />
              </tr>
            </tfoot>
          </table>
        </section>

        {portfolio.rejected_symbols.length > 0 ? (
          <p className="mt-6 text-xs text-[#9CA3AF]">
            Note: {portfolio.rejected_symbols.length} ticker
            {portfolio.rejected_symbols.length === 1 ? '' : 's'} omitted before
            locking after failing Yahoo Finance lookup (
            {portfolio.rejected_symbols.map((r) => r.symbol).join(', ')}).
          </p>
        ) : null}
      </main>
    </div>
  );
}
