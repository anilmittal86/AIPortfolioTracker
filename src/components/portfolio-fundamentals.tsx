'use client';

import type { CompositionFilter } from '@/components/portfolio-composition';
import { formatDisplayDate } from '@/lib/format';
import type { MarketCode } from '@/lib/markets/registry';
import {
  formatDecimalPct,
  formatLiquidityThresholdLabel,
  formatMultiple,
  formatTurnover,
  type PortfolioFundamentalsSummary,
} from '@/lib/portfolios/fundamentals';

interface PortfolioFundamentalsProps {
  summary: PortfolioFundamentalsSummary;
  portfolioHasFundamentals: boolean;
  market: MarketCode;
  activeFilter: CompositionFilter;
}

function growthColorClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return 'text-zinc-400 dark:text-zinc-500';
  }
  if (value > 0) return 'text-emerald-700 dark:text-emerald-400';
  if (value < 0) return 'text-rose-700 dark:text-rose-400';
  return 'text-zinc-900 dark:text-zinc-100';
}

export function PortfolioFundamentals({
  summary,
  portfolioHasFundamentals,
  market,
  activeFilter,
}: PortfolioFundamentalsProps) {
  if (!portfolioHasFundamentals) {
    return (
      <section aria-label="Portfolio fundamentals" className="mt-6">
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          Fundamentals syncing at next market refresh.
        </p>
      </section>
    );
  }

  const insiderLabel = market === 'IN' ? 'Promoter / Insider' : 'Insider';
  const thresholdLabel = formatLiquidityThresholdLabel(market);
  const roeTooltip = `Weighted mean: ${formatDecimalPct(summary.weighted_roe)} · Implied (P/B ÷ P/E): ${formatDecimalPct(summary.implied_roe)}`;
  const profitNegRatio =
    summary.profit_total_count > 0
      ? summary.profit_neg_count / summary.profit_total_count
      : 0;

  const insidersPct =
    summary.weighted_insiders_pct !== null
      ? Math.max(0, Math.min(1, summary.weighted_insiders_pct))
      : 0;
  const instPct =
    summary.weighted_institutions_pct !== null
      ? Math.max(0, Math.min(1, summary.weighted_institutions_pct))
      : 0;
  const publicPct =
    summary.weighted_public_pct !== null
      ? Math.max(0, Math.min(1, summary.weighted_public_pct))
      : 0;
  const hasOwnership = summary.ownership_coverage.covered > 0;
  const barTotal = Math.max(1e-6, insidersPct + instPct + publicPct);

  const rightMetaText = activeFilter
    ? `Filtered: ${activeFilter.value} (${summary.total_holdings} stock${summary.total_holdings === 1 ? '' : 's'})`
    : `Current weights · Yahoo Finance${summary.as_of ? ` · Updated ${formatDisplayDate(summary.as_of)}` : ''}`;

  return (
    <section aria-label="Portfolio fundamentals" className="mt-6 space-y-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400">
          Portfolio Fundamentals
        </h2>
        <p className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
          {rightMetaText}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Card 1 — Valuation */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div>
            <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
              Valuation
            </h3>

            <div className="mt-3.5 grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
                  Portfolio P/E
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                  {formatMultiple(summary.weighted_pe)}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
                  Portfolio P/B
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                  {formatMultiple(summary.weighted_pb)}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <span
                  title={roeTooltip}
                  className="cursor-help text-zinc-500 underline decoration-zinc-300 decoration-dotted underline-offset-2 dark:text-zinc-400 dark:decoration-zinc-700"
                >
                  Median ROE
                </span>
                <span
                  title={roeTooltip}
                  className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100"
                >
                  {formatDecimalPct(summary.median_roe)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Dividend Yield
                </span>
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatDecimalPct(summary.weighted_dividend_yield, {
                    decimals: 2,
                  })}
                </span>
              </div>
            </div>
          </div>

          <p className="mt-3 font-mono text-[10.5px] tabular-nums text-zinc-400 dark:text-zinc-500">
            Harmonic mean · {summary.pe_coverage.covered}/
            {summary.pe_coverage.total} stocks
          </p>
        </div>

        {/* Card 2 — Growth & Leverage */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div>
            <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
              Growth &amp; Leverage
            </h3>

            <div className="mt-3.5 grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
                  Sales YoY (MRQ)
                </p>
                <p
                  className={`mt-1 font-mono text-xl font-semibold tabular-nums ${growthColorClass(
                    summary.median_revenue_growth_yoy
                  )}`}
                >
                  {formatDecimalPct(summary.median_revenue_growth_yoy, {
                    signed: true,
                  })}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
                  Profit YoY (MRQ)
                </p>
                <p
                  className={`mt-1 font-mono text-xl font-semibold tabular-nums ${growthColorClass(
                    summary.median_earnings_growth_yoy
                  )}`}
                >
                  {formatDecimalPct(summary.median_earnings_growth_yoy, {
                    signed: true,
                  })}
                </p>
                {summary.profit_total_count > 0 ? (
                  <p
                    className={`mt-0.5 font-mono text-[10.5px] tabular-nums ${
                      profitNegRatio >= 0.25
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                  >
                    {summary.profit_neg_count}/{summary.profit_total_count} neg.
                  </p>
                ) : null}
              </div>
            </div>

            <div className="mt-4 space-y-2 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Debt / Equity (ex-Fin)
                </span>
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatMultiple(summary.median_debt_to_equity_ex_fin, 2)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Coverage
                </span>
                <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {summary.de_coverage.covered}/{summary.de_coverage.total}{' '}
                  non-fin
                </span>
              </div>
            </div>
          </div>

          <p className="mt-3 font-mono text-[10.5px] tabular-nums text-zinc-400 dark:text-zinc-500">
            Weighted median · latest reported quarter
          </p>
        </div>

        {/* Card 3 — Ownership & Liquidity */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                Ownership &amp; Liquidity
              </h3>
              {market === 'IN' ? (
                <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                  Inst. = FII + DII
                </span>
              ) : null}
            </div>

            {hasOwnership ? (
              <div className="mt-3.5">
                <div
                  role="img"
                  aria-label={`Ownership breakdown: ${insiderLabel} ${(insidersPct * 100).toFixed(1)}%, Institutional ${(instPct * 100).toFixed(1)}%, Public ${(publicPct * 100).toFixed(1)}%`}
                  className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
                >
                  {insidersPct > 0 ? (
                    <div
                      className="h-full bg-zinc-900 dark:bg-zinc-100"
                      style={{
                        width: `${((insidersPct / barTotal) * 100).toFixed(1)}%`,
                      }}
                    />
                  ) : null}
                  {instPct > 0 ? (
                    <div
                      className="h-full bg-zinc-500 dark:bg-zinc-400"
                      style={{
                        width: `${((instPct / barTotal) * 100).toFixed(1)}%`,
                      }}
                    />
                  ) : null}
                  {publicPct > 0 ? (
                    <div
                      className="h-full bg-zinc-200 dark:bg-zinc-700"
                      style={{
                        width: `${((publicPct / barTotal) * 100).toFixed(1)}%`,
                      }}
                    />
                  ) : null}
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]">
                  <div className="min-w-0">
                    <span className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-xs bg-zinc-900 dark:bg-zinc-100"
                      />
                      <span className="truncate">{insiderLabel}</span>
                    </span>
                    <span className="mt-0.5 block font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatDecimalPct(insidersPct)}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-xs bg-zinc-500 dark:bg-zinc-400"
                      />
                      <span className="truncate">Institutional</span>
                    </span>
                    <span className="mt-0.5 block font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatDecimalPct(instPct)}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-xs bg-zinc-200 dark:bg-zinc-700"
                      />
                      <span className="truncate">Public</span>
                    </span>
                    <span className="mt-0.5 block font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatDecimalPct(publicPct)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-3.5 text-xs text-zinc-400 dark:text-zinc-500">
                Ownership data unavailable for this selection.
              </p>
            )}

            <div className="mt-4 space-y-1.5 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800/80">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Median Daily Turnover
                </span>
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatTurnover(summary.median_daily_turnover, market, {
                    includePerDay: true,
                  })}
                </span>
              </div>
            </div>
          </div>

          <p
            className={`mt-3 font-mono text-[10.5px] tabular-nums ${
              summary.low_liquidity_count > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            {summary.low_liquidity_count} illiquid (&lt;{thresholdLabel}) ·{' '}
            {summary.ownership_coverage.covered}/
            {summary.ownership_coverage.total} own.
          </p>
        </div>
      </div>
    </section>
  );
}
