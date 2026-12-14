'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Globe,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { NavChart } from '@/components/nav-chart';
import { BENCHMARK_DEFINITIONS } from '@/lib/benchmarks';
import { formatInr, formatReturnText, returnColorClass } from '@/lib/format';
import type { PortfolioDetailResponse } from '@/lib/portfolios/service';

type HoldingSortKey =
  | 'symbol'
  | 'weight_pct'
  | 'entry_price'
  | 'latest_price'
  | 'stock_return_pct'
  | 'contribution_pct';

export function PortfolioDetailClient({
  initialDetail,
}: {
  initialDetail: PortfolioDetailResponse;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<PortfolioDetailResponse>(initialDetail);
  const [benchmarkOverride, setBenchmarkOverride] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [sortKey, setSortKey] = useState<HoldingSortKey>('weight_pct');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showAuditDetails, setShowAuditDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleBenchmarkChange(nextBench: string) {
    setBenchmarkOverride(nextBench);
    const sp = nextBench ? `?benchmark=${encodeURIComponent(nextBench)}` : '';
    const res = await fetch(`/api/portfolios/${detail.portfolio.slug}${sp}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const updated = (await res.json()) as PortfolioDetailResponse;
      setDetail(updated);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/portfolios/${detail.portfolio.slug}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error ?? 'Failed to delete portfolio.');
        setDeleting(false);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setErrorMsg('Network error while deleting portfolio.');
      setDeleting(false);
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

  const filteredHoldings = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const list = q
      ? detail.holdings.filter(
          (h) =>
            h.symbol.toLowerCase().includes(q) ||
            h.company_name.toLowerCase().includes(q) ||
            h.rationale.toLowerCase().includes(q)
        )
      : [...detail.holdings];

    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      return (a[sortKey] - b[sortKey]) * dir;
    });
    return list;
  }, [detail.holdings, searchFilter, sortKey, sortDir]);

  const sortIcon = (key: HoldingSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 text-[#9CA3AF]" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-[#111827]" />
    ) : (
      <ArrowUp className="h-3 w-3 text-[#111827]" />
    );
  };

  const { portfolio, metrics } = detail;

  const kpis: Array<{ label: string; value: number | null }> = [
    { label: '1M Return', value: metrics.return_1m },
    { label: '3M Return', value: metrics.return_3m },
    { label: '6M Return', value: metrics.return_6m },
    { label: '1Y Return', value: metrics.return_1y },
    { label: 'ITD Return', value: metrics.return_itd },
    { label: 'Alpha vs Benchmark', value: metrics.alpha },
    { label: 'Max Drawdown', value: metrics.max_drawdown },
  ];

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827]">
      <header className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F8F9FA]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Dashboard
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-[#111827]">
                  {portfolio.title}
                </h1>
                {portfolio.is_demo_seed ? (
                  <span className="rounded border border-[#E5E7EB] bg-[#F8F9FA] px-1.5 py-0.5 font-mono text-[10px] text-[#6B7280]">
                    Demo
                  </span>
                ) : null}
              </div>
              <p className="font-mono text-[11px] tabular-nums text-[#6B7280]">
                T0 Lock: {portfolio.t0_price_date} · Capital:{' '}
                {formatInr(portfolio.initial_capital)} · Universe:{' '}
                {portfolio.target_universe}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={benchmarkOverride}
              onChange={(e) => handleBenchmarkChange(e.target.value)}
              aria-label="Comparison benchmark"
              className="h-8 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
            >
              <option value="">
                Benchmark: {portfolio.benchmark_symbol}
              </option>
              {BENCHMARK_DEFINITIONS.map((b) => (
                <option key={b.yfTicker} value={b.yfTicker}>
                  Compare: {b.displayName} ({b.yfTicker})
                </option>
              ))}
            </select>

            {confirmDelete ? (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                <span className="text-xs text-[#B91C1C]">Confirm delete?</span>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="rounded bg-[#B91C1C] px-2 py-0.5 text-xs font-medium text-white hover:bg-[#991B1B] disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : 'Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded border border-[#E5E7EB] bg-white px-2 py-0.5 text-xs text-[#111827]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Portfolio
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
        {errorMsg ? (
          <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
            {errorMsg}
          </div>
        ) : null}

        {/* Verbatim Prompt & Audit Metadata */}
        <section className="rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                Immutable Prompt Snapshot
              </span>
              <span className="rounded border border-[#E5E7EB] bg-white px-2 py-0.5 font-mono text-[11px] text-[#111827]">
                {portfolio.model_id} ({portfolio.model_provider})
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] text-[#6B7280]">
                <Globe className="h-3 w-3" />
                {portfolio.web_search_enabled ? 'Web Search ON' : 'Web Search OFF'}
              </span>
              <span className="rounded border border-[#E5E7EB] bg-white px-2 py-0.5 font-mono text-[11px] text-[#6B7280]">
                {portfolio.generation_mode}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAuditDetails((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] ${
                  portfolio.rejected_symbols.length > 0
                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                    : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                }`}
              >
                <ShieldAlert className="h-3 w-3" />
                Rejected Tickers: {portfolio.rejected_symbols.length}
              </button>
              <button
                type="button"
                onClick={() => setShowAuditDetails((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] ${
                  portfolio.out_of_universe_symbols.length > 0
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                    : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                }`}
              >
                <AlertTriangle className="h-3 w-3" />
                Out-of-Universe: {portfolio.out_of_universe_symbols.length}
              </button>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-[#111827]">
            “{portfolio.prompt_text}”
          </p>

          {showAuditDetails &&
          (portfolio.rejected_symbols.length > 0 ||
            portfolio.out_of_universe_symbols.length > 0) ? (
            <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#E5E7EB] pt-4 md:grid-cols-2">
              <div className="rounded border border-[#E5E7EB] bg-white p-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Rejected Symbols ({portfolio.rejected_symbols.length})
                </h3>
                {portfolio.rejected_symbols.length === 0 ? (
                  <p className="mt-2 text-xs text-[#6B7280]">None</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-xs">
                    {portfolio.rejected_symbols.map((r) => (
                      <li
                        key={r.symbol}
                        className="flex justify-between gap-2 border-b border-[#E5E7EB] pb-1 last:border-b-0"
                      >
                        <span className="font-mono font-medium text-[#B91C1C]">
                          {r.symbol} ({r.weight_pct.toFixed(2)}%)
                        </span>
                        <span className="text-right text-[#6B7280]">
                          {r.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded border border-[#E5E7EB] bg-white p-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Out-of-Universe Symbols ({portfolio.out_of_universe_symbols.length})
                </h3>
                {portfolio.out_of_universe_symbols.length === 0 ? (
                  <p className="mt-2 text-xs text-[#6B7280]">None</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-xs">
                    {portfolio.out_of_universe_symbols.map((o) => (
                      <li
                        key={o.symbol}
                        className="flex justify-between gap-2 border-b border-[#E5E7EB] pb-1 last:border-b-0"
                      >
                        <span className="font-mono font-medium text-[#92400E]">
                          {o.symbol} ({o.weight_pct.toFixed(2)}%)
                        </span>
                        <span className="font-mono text-right text-[11px] text-[#6B7280]">
                          Actual: {o.actual_indices.join(', ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </section>

        {/* KPI Strip */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {kpis.map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-md border border-[#E5E7EB] bg-white px-3.5 py-3"
            >
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                {kpi.label}
              </p>
              <p
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${returnColorClass(
                  kpi.value
                )}`}
              >
                {formatReturnText(kpi.value)}
              </p>
            </div>
          ))}
        </section>

        {/* Full NAV Chart */}
        <section className="rounded-md border border-[#E5E7EB] bg-white p-5">
          <NavChart
            series={detail.nav_series}
            portfolioLabel={portfolio.title}
            benchmarkLabel={`${portfolio.active_benchmark_name} (${portfolio.active_benchmark_symbol})`}
            height={340}
          />
        </section>

        {/* Complete Sortable Holdings Table */}
        <section className="overflow-hidden rounded-md border border-[#E5E7EB] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#111827]">
                Constituent Holdings ({detail.holdings.length})
              </h2>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6B7280]">
                As of {metrics.as_of_date ?? portfolio.t0_price_date} · Elapsed:{' '}
                {metrics.elapsed_days} calendar days
              </p>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
              <input
                type="search"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter ticker, company, rationale..."
                className="h-8 w-64 rounded-md border border-[#E5E7EB] bg-white pr-2.5 pl-8 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F8F9FA] text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  <th className="px-3 py-2.5 text-left">
                    <button
                      type="button"
                      onClick={() => toggleSort('symbol')}
                      className="inline-flex items-center gap-1 hover:text-[#111827]"
                    >
                      Ticker {sortIcon('symbol')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-left">Company</th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('weight_pct')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[#111827]"
                    >
                      Weight % {sortIcon('weight_pct')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('entry_price')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[#111827]"
                    >
                      Entry Close {sortIcon('entry_price')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('latest_price')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[#111827]"
                    >
                      Latest Close {sortIcon('latest_price')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('stock_return_pct')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[#111827]"
                    >
                      Return % {sortIcon('stock_return_pct')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('contribution_pct')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[#111827]"
                    >
                      Contribution % {sortIcon('contribution_pct')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-left">Rationale</th>
                </tr>
              </thead>
              <tbody>
                {filteredHoldings.map((h) => (
                  <tr
                    key={h.symbol}
                    className="border-b border-[#E5E7EB] last:border-b-0 hover:bg-[#F8F9FA]/70"
                  >
                    <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-[#111827]">
                      {h.symbol}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2 text-[#111827]">
                      {h.company_name}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-[#111827]">
                      {h.weight_pct.toFixed(2)}%
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-[#6B7280]">
                      {h.entry_price.toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-[#111827]">
                      {h.latest_price.toFixed(2)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums ${returnColorClass(
                        h.stock_return_pct
                      )}`}
                    >
                      {formatReturnText(h.stock_return_pct)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums ${returnColorClass(
                        h.contribution_pct
                      )}`}
                    >
                      {formatReturnText(h.contribution_pct)}
                    </td>
                    <td className="max-w-md px-3 py-2 text-[#6B7280]">
                      {h.rationale}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
