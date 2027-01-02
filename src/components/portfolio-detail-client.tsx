'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Download, EyeOff, ShieldAlert, X } from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import {
  PortfolioComposition,
  type CompositionFilter,
} from '@/components/portfolio-composition';
import { PortfolioDossier } from '@/components/portfolio-dossier';
import { PortfolioFundamentals } from '@/components/portfolio-fundamentals';
import {
  formatDisplayDate,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import {
  formatDisplayModelName,
  getModelProviderMeta,
} from '@/lib/llm/display';
import { buildPortfolioComposition } from '@/lib/market-data/classification';
import {
  formatCurrencyAmount,
  getMarketConfig,
} from '@/lib/markets/registry';
import {
  computeHoldingDailyTurnover,
  computePortfolioFundamentals,
  formatDecimalPct,
  formatMultiple,
  formatTurnover,
  getLowLiquidityThreshold,
  isFinancialServicesSector,
} from '@/lib/portfolios/fundamentals';
import type { PortfolioDetailResponse } from '@/lib/portfolios/service';

type HoldingSortKey =
  | 'symbol'
  | 'company_name'
  | 'weight_pct'
  | 'entry_price'
  | 'latest_price'
  | 'stock_return_pct';

type FundamentalsSortKey =
  | 'symbol'
  | 'company_name'
  | 'weight_pct'
  | 'trailing_pe'
  | 'price_to_book'
  | 'roe'
  | 'revenue_growth_yoy'
  | 'earnings_growth_yoy'
  | 'debt_to_equity'
  | 'institutions_pct'
  | 'avg_daily_turnover';

type HoldingsTableTab = 'overview' | 'fundamentals';

export function PortfolioDetailClient({
  detail,
}: {
  detail: PortfolioDetailResponse;
}) {
  const [sortKey, setSortKey] = useState<HoldingSortKey>('weight_pct');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [holdingsTab, setHoldingsTab] = useState<HoldingsTableTab>('overview');
  const [fundSortKey, setFundSortKey] =
    useState<FundamentalsSortKey>('weight_pct');
  const [fundSortDir, setFundSortDir] = useState<'asc' | 'desc'>('desc');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [compositionFilter, setCompositionFilter] =
    useState<CompositionFilter>(null);
  const [highlightedSymbol, setHighlightedSymbol] = useState<string | null>(
    null
  );
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  function jumpToHoldingRow(symbol: string) {
    const cleanSym = symbol.trim().toUpperCase();
    // Clear active composition filter if the target stock is hidden by it
    if (
      compositionFilter &&
      !filteredHoldings.some((h) => h.symbol.toUpperCase() === cleanSym)
    ) {
      setCompositionFilter(null);
    }
    setHighlightedSymbol(cleanSym);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedSymbol((curr) => (curr === cleanSym ? null : curr));
    }, 2200);

    requestAnimationFrame(() => {
      const desktopEl = document.getElementById(`holding-row-${cleanSym}`);
      const mobileEl = document.getElementById(`holding-card-${cleanSym}`);
      const target =
        desktopEl && desktopEl.offsetParent !== null ? desktopEl : mobileEl;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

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

  async function handleExportExcel() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const res = await fetch(`/api/portfolios/${portfolio.slug}/export`);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setExportError(errBody.error ?? 'Unable to export Excel workbook.');
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') ?? '';
      const nameMatch = disposition.match(/filename="?([^"]+)"?/i);
      const fallbackName = `${portfolio.slug}-${metrics.as_of_date ?? portfolio.t0_price_date}.xlsx`;
      const filename = nameMatch?.[1]?.trim() || fallbackName;

      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setExportError('Network error while downloading Excel workbook.');
    } finally {
      setExporting(false);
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

  function toggleFundSort(key: FundamentalsSortKey) {
    if (fundSortKey === key) {
      setFundSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setFundSortKey(key);
      setFundSortDir('desc');
    }
  }

  const effectiveComposition = useMemo(
    () =>
      detail.composition ??
      buildPortfolioComposition(
        detail.holdings,
        detail.classification_settings,
        detail.portfolio.market
      ),
    [
      detail.composition,
      detail.holdings,
      detail.classification_settings,
      detail.portfolio.market,
    ]
  );

  const filteredHoldings = useMemo(() => {
    if (!compositionFilter) return detail.holdings;
    if (compositionFilter.type === 'cap') {
      return detail.holdings.filter(
        (h) => (h.market_cap_bucket ?? 'Unclassified') === compositionFilter.value
      );
    }
    return detail.holdings.filter(
      (h) => (h.sector ?? 'Unclassified') === compositionFilter.value
    );
  }, [detail.holdings, compositionFilter]);

  const sortedHoldings = useMemo(() => {
    const copy = [...filteredHoldings];
    const dir = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      if (sortKey === 'company_name') {
        return a.company_name.localeCompare(b.company_name) * dir;
      }
      return (a[sortKey] - b[sortKey]) * dir;
    });
    return copy;
  }, [filteredHoldings, sortKey, sortDir]);

  const sortedFundamentalsHoldings = useMemo(() => {
    const copy = [...filteredHoldings];
    const dir = fundSortDir === 'asc' ? 1 : -1;
    const getNumericVal = (
      h: (typeof copy)[number],
      key: FundamentalsSortKey
    ): number | null => {
      const f = h.fundamentals;
      switch (key) {
        case 'weight_pct':
          return h.weight_pct;
        case 'trailing_pe':
          return f?.trailing_pe ?? null;
        case 'price_to_book':
          return f?.price_to_book ?? null;
        case 'roe':
          return f?.roe ?? null;
        case 'revenue_growth_yoy':
          return f?.revenue_growth_yoy ?? null;
        case 'earnings_growth_yoy':
          return f?.earnings_growth_yoy ?? null;
        case 'debt_to_equity':
          return isFinancialServicesSector(h.sector)
            ? null
            : (f?.debt_to_equity ?? null);
        case 'institutions_pct':
          return f?.institutions_pct ?? null;
        case 'avg_daily_turnover':
          return (
            h.avg_daily_turnover ??
            computeHoldingDailyTurnover(f?.avg_daily_volume, h.latest_price)
          );
        default:
          return null;
      }
    };
    copy.sort((a, b) => {
      if (fundSortKey === 'symbol') {
        return a.symbol.localeCompare(b.symbol) * dir;
      }
      if (fundSortKey === 'company_name') {
        return a.company_name.localeCompare(b.company_name) * dir;
      }
      const av = getNumericVal(a, fundSortKey);
      const bv = getNumericVal(b, fundSortKey);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    });
    return copy;
  }, [filteredHoldings, fundSortKey, fundSortDir]);

  const portfolioHasFundamentals = useMemo(
    () =>
      (detail.portfolio_fundamentals?.covered_holdings_count ?? 0) > 0 ||
      detail.holdings.some((h) => Boolean(h.fundamentals?.fetched_at)),
    [detail.portfolio_fundamentals, detail.holdings]
  );

  const activeFundamentals = useMemo(() => {
    if (!compositionFilter && detail.portfolio_fundamentals) {
      return detail.portfolio_fundamentals;
    }
    return computePortfolioFundamentals(
      filteredHoldings,
      detail.portfolio.market
    );
  }, [
    compositionFilter,
    detail.portfolio_fundamentals,
    filteredHoldings,
    detail.portfolio.market,
  ]);

  const sortIndicator = (key: HoldingSortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const fundSortIndicator = (key: FundamentalsSortKey) => {
    if (fundSortKey !== key) return null;
    return fundSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const { portfolio, metrics, alpha_metrics, prompt_group } = detail;
  const marketCfg = getMarketConfig(portfolio.market);
  const portfolioCurrency = portfolio.currency || marketCfg.currency;
  const benchmarkName = portfolio.benchmark_name || marketCfg.benchmarkName;
  const displayModelName =
    portfolio.display_model_name ?? formatDisplayModelName(portfolio.model_id);
  const headingTitle = prompt_group?.display_title ?? portfolio.title;
  const isBearish = prompt_group?.polarity === 'bearish_watchlist';
  const showPeerSwitcher = Boolean(prompt_group && prompt_group.peers.length > 1);
  const hasMixedPeerStartDates = useMemo(() => {
    if (!prompt_group || prompt_group.peers.length <= 1) return false;
    return new Set(prompt_group.peers.map((peer) => peer.t0_price_date)).size > 1;
  }, [prompt_group]);

  const totalWeightPct = useMemo(
    () => sortedHoldings.reduce((sum, h) => sum + h.weight_pct, 0),
    [sortedHoldings]
  );

  const maxWeightPct = useMemo(() => {
    const maxVal = detail.holdings.reduce(
      (max, h) => (h.weight_pct > max ? h.weight_pct : max),
      0
    );
    return maxVal > 0 ? maxVal : 100;
  }, [detail.holdings]);

  const returnCards: Array<{
    label: string;
    value: number | null;
    benchmarkValue: number | null;
    alphaValue: number | null;
  }> = [
    {
      label: 'Since Inception',
      value: metrics.return_itd,
      benchmarkValue:
        alpha_metrics?.benchmarkSinceInceptionPct ?? metrics.benchmark_itd,
      alphaValue: alpha_metrics?.alphaSinceInceptionPct ?? null,
    },
    {
      label: '3M',
      value: metrics.return_3m,
      benchmarkValue: alpha_metrics?.benchmark3mPct ?? metrics.benchmark_3m,
      alphaValue: alpha_metrics?.alpha3mPct ?? null,
    },
    {
      label: '6M',
      value: metrics.return_6m,
      benchmarkValue: alpha_metrics?.benchmark6mPct ?? metrics.benchmark_6m,
      alphaValue: alpha_metrics?.alpha6mPct ?? null,
    },
    {
      label: '1Y',
      value: metrics.return_1y,
      benchmarkValue: alpha_metrics?.benchmark1yPct ?? metrics.benchmark_1y,
      alphaValue: alpha_metrics?.alpha1yPct ?? null,
    },
  ];

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="portfolios" />

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        {/* Breadcrumb */}
        {detail.is_hidden_view ? (
          <div
            role="status"
            className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
          >
            <EyeOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>
              {detail.is_owner
                ? portfolio.publish_status === 'pending_review'
                  ? 'Pending Leaderboard Approval'
                  : 'Private Portfolio · Only visible to you'
                : 'Hidden — visible to admins only'}
            </span>
          </div>
        ) : null}

        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs">
          {detail.is_owner && detail.is_hidden_view ? (
            <Link
              href="/dashboard"
              className="shrink-0 text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              ← Back to My Dashboard
            </Link>
          ) : (
            <Link
              href="/"
              className="shrink-0 text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              Portfolios
            </Link>
          )}
          <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
            /
          </span>
          <span className="min-w-0 truncate font-medium text-zinc-700 dark:text-zinc-300">
            {headingTitle} · {displayModelName}
          </span>
        </nav>

        {/* Header Block */}
        <header className="mt-4">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-[-0.025em] text-zinc-950 sm:text-2xl dark:text-zinc-50">
                {headingTitle}
              </h1>
              {isBearish ? (
                <span
                  title="Bearish Watchlist: negative returns indicate flagged stocks declined."
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-200/70 px-2 py-0.5 text-xs font-medium text-zinc-800 ring-1 ring-inset ring-zinc-300/80 dark:bg-zinc-800 dark:text-zinc-200 dark:ring-zinc-700"
                >
                  <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Bearish Watchlist</span>
                </span>
              ) : null}
              {portfolio.is_demo_seed ? (
                <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700/80">
                  Demo
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exporting}
              className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-2xs transition-colors hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 sm:w-auto dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:border-zinc-700 dark:hover:text-zinc-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
            </button>
          </div>

          {exportError ? (
            <p className="mt-2 text-xs text-rose-700 dark:text-rose-400">
              {exportError}
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="max-w-full truncate rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              Model:{' '}
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {displayModelName}
              </span>
            </span>
            <span className="rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              {marketCfg.label}
            </span>
            {prompt_group?.universe_label ? (
              <span className="rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                {prompt_group.universe_label}
              </span>
            ) : null}
            <span className="rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 font-mono text-xs tabular-nums text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              Inception: {formatDisplayDate(portfolio.t0_price_date)}
            </span>
            <span className="rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 font-mono text-xs tabular-nums text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              {detail.holdings.length} Stocks
            </span>
            <span className="rounded-md border border-zinc-200/80 bg-white px-2.5 py-1 font-mono text-xs tabular-nums text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              Prices as of {formatDisplayDate(metrics.as_of_date)}
            </span>
          </div>
        </header>

        {/* Peer Model Switcher */}
        {showPeerSwitcher && prompt_group ? (
          <section
            aria-label="Compare peer models"
            className="mt-5 rounded-xl border border-zinc-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
          >
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                Compare Peer Models ({prompt_group.peers.length})
              </p>
              {hasMixedPeerStartDates ? (
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Mixed start dates · Returns measured from each model&apos;s own inception date
                </p>
              ) : null}
            </div>
            <div className="no-scrollbar flex flex-nowrap gap-2 overflow-x-auto pb-0.5 sm:flex-wrap">
              {prompt_group.peers.map((peer) => {
                const providerMeta = getModelProviderMeta(
                  peer.model_id,
                  peer.model_provider
                );
                return (
                  <Link
                    key={peer.id}
                    href={`/portfolio/${peer.slug}`}
                    aria-current={peer.is_current ? 'page' : undefined}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors sm:min-h-0 ${
                      peer.is_current
                        ? 'border-zinc-950 bg-zinc-950 font-medium text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-200/80 bg-zinc-50/70 text-zinc-700 hover:border-zinc-300 hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-50'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        peer.is_current
                          ? 'bg-white dark:bg-zinc-950'
                          : providerMeta.dotClass
                      }`}
                    />
                    <span className="whitespace-nowrap">
                      {peer.display_model_name ??
                        formatDisplayModelName(peer.model_id)}
                    </span>
                    {peer.is_hidden ? (
                      <span
                        className={`rounded px-1 py-0.5 text-[10px] font-medium ${
                          peer.is_current
                            ? 'bg-white/20 text-white dark:bg-zinc-950/15 dark:text-zinc-950'
                            : 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25'
                        }`}
                      >
                        Hidden
                      </span>
                    ) : null}
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        peer.is_current
                          ? 'text-zinc-300 dark:text-zinc-600'
                          : 'text-zinc-400 dark:text-zinc-500'
                      }`}
                    >
                      {formatDisplayDate(peer.t0_price_date)}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-medium tabular-nums ${
                        peer.is_current
                          ? 'text-white dark:text-zinc-950'
                          : isBearish
                            ? 'text-zinc-700 dark:text-zinc-300'
                            : returnColorClass(peer.return_itd)
                      }`}
                    >
                      {formatReturnText(peer.return_itd)}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Prompt Card */}
        <section className="mt-6 rounded-xl border border-zinc-200/80 bg-white px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:px-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              Prompt
            </p>
            <button
              type="button"
              onClick={handleCopyPrompt}
              aria-label="Copy prompt"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-zinc-200/80 bg-zinc-50/70 px-3 py-1 text-xs text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-white hover:text-zinc-950 sm:min-h-0 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              {copiedPrompt ? (
                <>
                  <Check className="h-3 w-3 text-emerald-700 dark:text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <p
            className={`mt-2 text-[14px] leading-relaxed text-zinc-700 dark:text-zinc-300 ${
              portfolio.prompt_text.trim().length > 160 && !promptExpanded
                ? 'line-clamp-2'
                : ''
            }`}
          >
            {portfolio.prompt_text}
          </p>
          {portfolio.prompt_text.trim().length > 160 ? (
            <button
              type="button"
              onClick={() => setPromptExpanded((v) => !v)}
              className="mt-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              {promptExpanded ? 'Show less' : 'Show more'}
            </button>
          ) : null}
        </section>

        {/* 4-Column Performance Cards */}
        <section className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          {returnCards.map((stat) => {
            const spread = stat.alphaValue;
            return (
              <div
                key={stat.label}
                className="min-w-0 rounded-xl border border-zinc-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-4 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                  {stat.label}
                </p>
                <p
                  title={
                    isBearish
                      ? 'Bearish Watchlist: negative returns indicate flagged stocks declined.'
                      : undefined
                  }
                  className={`mt-1.5 font-mono text-xl font-semibold tabular-nums sm:text-2xl ${
                    isBearish
                      ? stat.value === null
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : 'text-zinc-800 dark:text-zinc-200'
                      : returnColorClass(stat.value)
                  }`}
                >
                  {formatReturnText(stat.value)}
                </p>
                <div className="mt-2 space-y-0.5 font-mono text-[11px] tabular-nums sm:text-xs">
                  <p className="truncate text-zinc-500 dark:text-zinc-400">
                    {benchmarkName}: {formatReturnText(stat.benchmarkValue)}
                  </p>
                  <p className="truncate text-zinc-400 dark:text-zinc-500">
                    <span
                      className={
                        isBearish
                          ? spread === null
                            ? 'text-zinc-400 dark:text-zinc-500'
                            : 'text-zinc-700 dark:text-zinc-300'
                          : returnColorClass(spread)
                      }
                    >
                      {formatReturnText(spread)}
                    </span>{' '}
                    vs. {benchmarkName}
                  </p>
                </div>
              </div>
            );
          })}
        </section>

        {/* Section A — Model Selection Dossier */}
        <PortfolioDossier
          methodologyNotes={portfolio.methodology_notes ?? null}
          excludedCandidates={portfolio.excluded_candidates ?? null}
          limitations={portfolio.limitations ?? null}
          reasoningTrace={portfolio.reasoning_trace ?? null}
          reasoningType={portfolio.reasoning_type ?? null}
          citedSources={portfolio.cited_sources ?? null}
          searchQueries={portfolio.search_queries ?? null}
          sourceMatchedTickers={detail.source_matched_tickers}
          onSelectTicker={jumpToHoldingRow}
          createdAt={portfolio.created_at}
          generationMode={portfolio.generation_mode}
        />

        {/* Section B — Portfolio Composition */}
        <PortfolioComposition
          composition={effectiveComposition}
          activeFilter={compositionFilter}
          onFilterChange={setCompositionFilter}
        />

        {/* Section C — Portfolio Fundamentals */}
        <PortfolioFundamentals
          summary={activeFundamentals}
          portfolioHasFundamentals={portfolioHasFundamentals}
          market={portfolio.market}
          activeFilter={compositionFilter}
        />

        {/* Holdings View Switcher & Active Cross-Filter Pill */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Holdings table view"
              className="inline-flex h-8 items-center rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <button
                type="button"
                role="tab"
                aria-selected={holdingsTab === 'overview'}
                onClick={() => setHoldingsTab('overview')}
                className={`inline-flex h-7 items-center rounded-md px-3 text-xs font-medium transition-colors ${
                  holdingsTab === 'overview'
                    ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={holdingsTab === 'fundamentals'}
                onClick={() => setHoldingsTab('fundamentals')}
                className={`inline-flex h-7 items-center rounded-md px-3 text-xs font-medium transition-colors ${
                  holdingsTab === 'fundamentals'
                    ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                Fundamentals
              </button>
            </div>
            {holdingsTab === 'fundamentals' ? (
              <span
                title="Checks: Profit YoY < 0%, ROE < 12%, Non-fin D/E > 1.0x, Turnover < ₹5 Cr / $2M"
                className={`inline-flex h-6 cursor-help items-center rounded-md px-2 font-mono text-[11px] font-medium tabular-nums ring-1 ring-inset ${
                  activeFundamentals.flagged_holdings_count > 0
                    ? 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25'
                    : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-500/25'
                }`}
              >
                {activeFundamentals.flagged_holdings_count} flag
                {activeFundamentals.flagged_holdings_count === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>

          {compositionFilter ? (
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300">
              <span>
                Filtered by:{' '}
                <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                  {compositionFilter.value}
                </span>{' '}
                <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  ({sortedHoldings.length} stock
                  {sortedHoldings.length === 1 ? '' : 's'})
                </span>
              </span>
              <button
                type="button"
                onClick={() => setCompositionFilter(null)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-200/70 hover:text-zinc-950 sm:min-h-0 sm:py-0.5 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
              >
                <X aria-hidden="true" className="h-3 w-3" />
                <span>Clear</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Holdings Sheet */}
        <section className="mt-3 overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          {holdingsTab === 'overview' ? (
            <>
          {/* Mobile Holdings Card List */}
          <div className="md:hidden">
            <div className="flex items-center justify-between border-b border-zinc-200/80 bg-zinc-50/70 px-4 py-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/90">
              <span className="font-mono font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
                {sortedHoldings.length} Stocks ·{' '}
                {compositionFilter ? 'Subset Weight ' : 'Total Weight '}
                <span className="text-zinc-950 dark:text-zinc-50">
                  {totalWeightPct.toFixed(2)}%
                </span>
              </span>
            </div>

            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {sortedHoldings.map((h) => {
                const isHighlighted =
                  highlightedSymbol === h.symbol.trim().toUpperCase();
                const hasMetaLine =
                  Boolean(h.weight_rationale) ||
                  Boolean(h.matched_sources && h.matched_sources.length > 0);
                return (
                <div
                  key={h.symbol}
                  id={`holding-card-${h.symbol.trim().toUpperCase()}`}
                  className={`px-4 py-3.5 transition-colors duration-300 ${
                    isHighlighted ? 'bg-amber-50/70 dark:bg-amber-950/25' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {h.symbol}
                      </span>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {h.weight_pct.toFixed(2)}%
                      </span>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-sm font-medium tabular-nums ${returnColorClass(
                        h.stock_return_pct
                      )}`}
                    >
                      {formatReturnText(h.stock_return_pct)}
                    </span>
                  </div>

                  <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {h.company_name}
                  </p>
                  {h.market_cap_bucket || h.sector ? (
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-zinc-400 dark:text-zinc-500">
                      {h.market_cap_bucket &&
                      h.market_cap_bucket !== 'Unclassified' ? (
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                          {h.market_cap_bucket}
                        </span>
                      ) : null}
                      {h.sector && h.sector !== 'Unclassified' ? (
                        <span>{h.sector}</span>
                      ) : null}
                    </p>
                  ) : null}

                  <p className="mt-1.5 font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                    Entry{' '}
                    {formatCurrencyAmount(h.entry_price, portfolioCurrency)}{' '}
                    · Latest{' '}
                    {formatCurrencyAmount(h.latest_price, portfolioCurrency)}
                  </p>

                  {h.rationale ? (
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {h.rationale}
                    </p>
                  ) : null}
                  {hasMetaLine ? (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {h.weight_rationale ? (
                        <span>
                          <span className="font-medium text-zinc-600 dark:text-zinc-300">
                            Weight:
                          </span>{' '}
                          {h.weight_rationale}
                        </span>
                      ) : null}
                      {h.matched_sources?.slice(0, 2).map((src) => (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={src.title}
                          className="rounded border border-zinc-200/80 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-700/80 dark:bg-zinc-950/60 dark:text-zinc-300 dark:hover:border-zinc-500 dark:hover:text-zinc-50"
                        >
                          {src.domain} ↗
                        </a>
                      ))}
                    </div>
                  ) : null}
                </div>
                );
              })}
            </div>
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-zinc-200/70 bg-zinc-50/70 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
                  <th className="py-3 pr-3 pl-5 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('symbol')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Ticker {sortIndicator('symbol')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('company_name')}
                      className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Company {sortIndicator('company_name')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('weight_pct')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Weight {sortIndicator('weight_pct')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('entry_price')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Entry Close {sortIndicator('entry_price')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('latest_price')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Latest Close {sortIndicator('latest_price')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('stock_return_pct')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      Return {sortIndicator('stock_return_pct')}
                    </button>
                  </th>
                  <th className="py-3 pr-5 pl-3 text-left font-medium">
                    Rationale
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {sortedHoldings.map((h) => {
                  const barPct = Math.max(
                    4,
                    Math.min(100, (h.weight_pct / maxWeightPct) * 100)
                  );
                  const isHighlighted =
                    highlightedSymbol === h.symbol.trim().toUpperCase();
                  const hasMetaLine =
                    Boolean(h.weight_rationale) ||
                    Boolean(h.matched_sources && h.matched_sources.length > 0);
                  return (
                    <tr
                      key={h.symbol}
                      id={`holding-row-${h.symbol.trim().toUpperCase()}`}
                      className={`transition-colors duration-300 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 ${
                        isHighlighted
                          ? 'bg-amber-50/75 dark:bg-amber-950/25'
                          : ''
                      }`}
                    >
                      <td className="whitespace-nowrap py-4 pr-3 pl-5 font-mono text-xs font-medium text-zinc-950 dark:text-zinc-50">
                        {h.symbol}
                      </td>
                      <td
                        title={[
                          h.company_name,
                          h.market_cap_bucket,
                          h.sector,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        className="max-w-[220px] px-3 py-4 text-xs text-zinc-900 dark:text-zinc-200"
                      >
                        <div className="truncate">{h.company_name}</div>
                        {(h.market_cap_bucket &&
                          h.market_cap_bucket !== 'Unclassified') ||
                        (h.sector && h.sector !== 'Unclassified') ? (
                          <div className="mt-0.5 truncate text-[10.5px] text-zinc-400 dark:text-zinc-500">
                            {[
                              h.market_cap_bucket !== 'Unclassified'
                                ? h.market_cap_bucket
                                : null,
                              h.sector !== 'Unclassified' ? h.sector : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2.5">
                          <span
                            aria-hidden="true"
                            className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-zinc-100 sm:inline-block dark:bg-zinc-800"
                          >
                            <span
                              className="block h-full rounded-full bg-zinc-800 dark:bg-zinc-300"
                              style={{ width: `${barPct.toFixed(1)}%` }}
                            />
                          </span>
                          <span className="font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                            {h.weight_pct.toFixed(2)}%
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatCurrencyAmount(h.entry_price, portfolioCurrency)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 text-right font-mono text-xs tabular-nums text-zinc-950 dark:text-zinc-100">
                        {formatCurrencyAmount(h.latest_price, portfolioCurrency)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-3 py-4 text-right font-mono text-xs font-medium tabular-nums ${returnColorClass(
                          h.stock_return_pct
                        )}`}
                      >
                        {formatReturnText(h.stock_return_pct)}
                      </td>
                      <td className="max-w-md py-4 pr-5 pl-3 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                        <div>{h.rationale}</div>
                        {hasMetaLine ? (
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                            {h.weight_rationale ? (
                              <span>
                                <span className="font-medium text-zinc-600 dark:text-zinc-300">
                                  Weight:
                                </span>{' '}
                                {h.weight_rationale}
                              </span>
                            ) : null}
                            {h.matched_sources?.slice(0, 2).map((src) => (
                              <a
                                key={src.url}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={src.title}
                                className="rounded border border-zinc-200/80 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-700/80 dark:bg-zinc-950/60 dark:text-zinc-300 dark:hover:border-zinc-500 dark:hover:text-zinc-50"
                              >
                                {src.domain} ↗
                              </a>
                            ))}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200/80 bg-zinc-50/70 text-xs font-medium text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-100">
                  <td className="whitespace-nowrap py-3.5 pr-3 pl-5 font-mono">
                    Total
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {sortedHoldings.length} Stocks
                    {compositionFilter ? ` of ${detail.holdings.length}` : ''}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono tabular-nums">
                    {totalWeightPct.toFixed(2)}%
                  </td>
                  <td colSpan={4} className="py-3.5 pr-5 pl-3" />
                </tr>
              </tfoot>
            </table>
          </div>
            </>
          ) : (
            <>
              {/* Mobile Fundamentals Card List */}
              <div className="md:hidden">
                <div className="flex items-center justify-between border-b border-zinc-200/80 bg-zinc-50/70 px-4 py-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/90">
                  <span className="font-mono font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
                    {sortedFundamentalsHoldings.length} Stocks · Fundamentals
                  </span>
                </div>
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {sortedFundamentalsHoldings.map((h) => {
                    const f = h.fundamentals;
                    const isFin = isFinancialServicesSector(h.sector);
                    const turnover =
                      h.avg_daily_turnover ??
                      computeHoldingDailyTurnover(
                        f?.avg_daily_volume,
                        h.latest_price
                      );
                    const liqThreshold = getLowLiquidityThreshold(portfolio.market);
                    const isLowLiq = turnover !== null && turnover < liqThreshold;
                    const roeClass =
                      f?.roe == null
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : f.roe < 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : f.roe < 0.12
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-zinc-900 dark:text-zinc-100';
                    const salesClass =
                      f?.revenue_growth_yoy == null
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : f.revenue_growth_yoy < 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-zinc-700 dark:text-zinc-300';
                    const profitClass =
                      f?.earnings_growth_yoy == null
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : f.earnings_growth_yoy < 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : f.earnings_growth_yoy >= 0.15
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-zinc-700 dark:text-zinc-300';
                    const deClass =
                      isFin || f?.debt_to_equity == null
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : f.debt_to_equity > 1.0
                          ? 'text-rose-700 dark:text-rose-400'
                          : f.debt_to_equity > 0.5
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-zinc-900 dark:text-zinc-100';
                    const isHighlighted =
                      highlightedSymbol === h.symbol.trim().toUpperCase();
                    return (
                      <div
                        key={h.symbol}
                        id={`holding-card-${h.symbol.trim().toUpperCase()}`}
                        className={`px-4 py-3.5 transition-colors duration-300 ${
                          isHighlighted
                            ? 'bg-amber-50/70 dark:bg-amber-950/25'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                              {h.symbol}
                            </span>
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                              {h.weight_pct.toFixed(2)}%
                            </span>
                          </div>
                          <span
                            className={`font-mono text-xs tabular-nums ${
                              isLowLiq
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            {formatTurnover(turnover, portfolio.market, {
                              includePerDay: false,
                            })}
                            /d
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                          {h.company_name}
                        </p>
                        <div className="mt-2.5 grid grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              P/E
                            </span>
                            <span className="text-zinc-900 dark:text-zinc-100">
                              {formatMultiple(f?.trailing_pe)}
                            </span>
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              P/B
                            </span>
                            <span className="text-zinc-900 dark:text-zinc-100">
                              {formatMultiple(f?.price_to_book)}
                            </span>
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              ROE
                            </span>
                            <span className={roeClass}>
                              {formatDecimalPct(f?.roe)}
                            </span>
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              D/E
                            </span>
                            <span
                              title={
                                isFin
                                  ? 'Debt/Equity excluded for Financial Services'
                                  : 'Consolidated Yahoo D/E (may include captive finance subsidiaries)'
                              }
                              className={deClass}
                            >
                              {isFin ? (
                                <span>— Fin</span>
                              ) : (
                                formatMultiple(f?.debt_to_equity, 2)
                              )}
                            </span>
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              Sales YoY
                            </span>
                            <span className={salesClass}>
                              {formatDecimalPct(f?.revenue_growth_yoy, {
                                signed: true,
                              })}
                            </span>
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              Profit YoY
                            </span>
                            <span className={profitClass}>
                              {formatDecimalPct(f?.earnings_growth_yoy, {
                                signed: true,
                              })}
                            </span>
                          </div>
                          <div className="col-span-2">
                            <span className="block font-sans text-[10px] text-zinc-400 dark:text-zinc-500">
                              Inst. %
                            </span>
                            <span className="text-zinc-900 dark:text-zinc-100">
                              {formatDecimalPct(f?.institutions_pct)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Desktop Fundamentals Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-zinc-200/70 bg-zinc-50/70 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
                      <th className="py-3 pr-3 pl-5 text-left font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('symbol')}
                          className="inline-flex items-center gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Ticker {fundSortIndicator('symbol')}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-left font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('company_name')}
                          className="inline-flex items-center gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Company {fundSortIndicator('company_name')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('weight_pct')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Weight {fundSortIndicator('weight_pct')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('trailing_pe')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          P/E {fundSortIndicator('trailing_pe')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('price_to_book')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          P/B {fundSortIndicator('price_to_book')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('roe')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          ROE {fundSortIndicator('roe')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('revenue_growth_yoy')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Sales YoY {fundSortIndicator('revenue_growth_yoy')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('earnings_growth_yoy')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Profit YoY {fundSortIndicator('earnings_growth_yoy')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('debt_to_equity')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          D/E {fundSortIndicator('debt_to_equity')}
                        </button>
                      </th>
                      <th className="px-2.5 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('institutions_pct')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Inst. % {fundSortIndicator('institutions_pct')}
                        </button>
                      </th>
                      <th className="py-3 pr-5 pl-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('avg_daily_turnover')}
                          className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          Turnover/day {fundSortIndicator('avg_daily_turnover')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {sortedFundamentalsHoldings.map((h) => {
                      const f = h.fundamentals;
                      const isFin = isFinancialServicesSector(h.sector);
                      const turnover =
                        h.avg_daily_turnover ??
                        computeHoldingDailyTurnover(
                          f?.avg_daily_volume,
                          h.latest_price
                        );
                      const liqThreshold = getLowLiquidityThreshold(
                        portfolio.market
                      );
                      const isLowLiq =
                        turnover !== null && turnover < liqThreshold;
                      const roeClass =
                        f?.roe == null
                          ? 'text-zinc-400 dark:text-zinc-500'
                          : f.roe < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : f.roe < 0.12
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-zinc-900 dark:text-zinc-100';
                      const salesClass =
                        f?.revenue_growth_yoy == null
                          ? 'text-zinc-400 dark:text-zinc-500'
                          : f.revenue_growth_yoy < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-zinc-700 dark:text-zinc-300';
                      const profitClass =
                        f?.earnings_growth_yoy == null
                          ? 'text-zinc-400 dark:text-zinc-500'
                          : f.earnings_growth_yoy < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : f.earnings_growth_yoy >= 0.15
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-zinc-700 dark:text-zinc-300';
                      const deClass =
                        isFin || f?.debt_to_equity == null
                          ? 'text-zinc-400 dark:text-zinc-500'
                          : f.debt_to_equity > 1.0
                            ? 'text-rose-700 dark:text-rose-400'
                            : f.debt_to_equity > 0.5
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-zinc-900 dark:text-zinc-100';
                      const isHighlighted =
                        highlightedSymbol === h.symbol.trim().toUpperCase();
                      return (
                        <tr
                          key={h.symbol}
                          id={`holding-row-${h.symbol.trim().toUpperCase()}`}
                          className={`transition-colors duration-300 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 ${
                            isHighlighted
                              ? 'bg-amber-50/75 dark:bg-amber-950/25'
                              : ''
                          }`}
                        >
                          <td className="whitespace-nowrap py-3.5 pr-3 pl-5 font-mono text-xs font-medium text-zinc-950 dark:text-zinc-50">
                            {h.symbol}
                          </td>
                          <td
                            title={h.company_name}
                            className="max-w-[200px] truncate px-3 py-3.5 text-xs text-zinc-800 dark:text-zinc-200"
                          >
                            {h.company_name}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                            {h.weight_pct.toFixed(2)}%
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatMultiple(f?.trailing_pe)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatMultiple(f?.price_to_book)}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums ${roeClass}`}
                          >
                            {formatDecimalPct(f?.roe)}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums ${salesClass}`}
                          >
                            {formatDecimalPct(f?.revenue_growth_yoy, {
                              signed: true,
                            })}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums ${profitClass}`}
                          >
                            {formatDecimalPct(f?.earnings_growth_yoy, {
                              signed: true,
                            })}
                          </td>
                          <td
                            title={
                              isFin
                                ? 'Debt/Equity excluded for Financial Services'
                                : 'Consolidated Yahoo D/E (may include captive finance subsidiaries)'
                            }
                            className={`whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums ${deClass}`}
                          >
                            {isFin ? (
                              <span>
                                —{' '}
                                <span className="rounded bg-zinc-100 px-1 py-0.5 font-sans text-[10px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                  Fin
                                </span>
                              </span>
                            ) : (
                              formatMultiple(f?.debt_to_equity, 2)
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3.5 text-right font-mono text-xs tabular-nums text-zinc-700 dark:text-zinc-300">
                            {formatDecimalPct(f?.institutions_pct)}
                          </td>
                          <td
                            className={`whitespace-nowrap py-3.5 pr-5 pl-2.5 text-right font-mono text-xs tabular-nums ${
                              isLowLiq
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            {formatTurnover(turnover, portfolio.market, {
                              includePerDay: false,
                            })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-zinc-200/80 bg-zinc-50/70 text-xs font-medium text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-100">
                      <td className="whitespace-nowrap py-3.5 pr-3 pl-5 font-mono">
                        Total
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                        {sortedFundamentalsHoldings.length} Stocks
                        {compositionFilter
                          ? ` of ${detail.holdings.length}`
                          : ''}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3.5 text-right font-mono tabular-nums">
                        {totalWeightPct.toFixed(2)}%
                      </td>
                      <td colSpan={8} className="py-3.5 pr-5 pl-2.5" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </section>

        {portfolio.rejected_symbols.length > 0 ? (
          <p className="mt-4 text-xs text-zinc-400 dark:text-zinc-500">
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
