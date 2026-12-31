'use client';

import type { PortfolioCompositionSummary } from '@/lib/market-data/classification';

export type CompositionFilter =
  | { type: 'cap'; value: string }
  | { type: 'sector'; value: string }
  | null;

interface PortfolioCompositionProps {
  composition: PortfolioCompositionSummary;
  activeFilter: CompositionFilter;
  onFilterChange: (next: CompositionFilter) => void;
}

const CAP_COLOR_CLASSES: Record<
  string,
  { stroke: string; dot: string }
> = {
  'Large Cap': {
    stroke: 'stroke-zinc-900 dark:stroke-zinc-100',
    dot: 'bg-zinc-900 dark:bg-zinc-100',
  },
  'Mid Cap': {
    stroke: 'stroke-zinc-500 dark:stroke-zinc-400',
    dot: 'bg-zinc-500 dark:bg-zinc-400',
  },
  'Small Cap': {
    stroke: 'stroke-emerald-600 dark:stroke-emerald-400',
    dot: 'bg-emerald-600 dark:bg-emerald-400',
  },
  Unclassified: {
    stroke: 'stroke-zinc-300 dark:stroke-zinc-700',
    dot: 'bg-zinc-300 dark:bg-zinc-700',
  },
};

export function PortfolioComposition({
  composition,
  activeFilter,
  onFilterChange,
}: PortfolioCompositionProps) {
  const {
    market_cap_buckets,
    sector_buckets,
    total_holdings,
    classification_label,
  } = composition;

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const positiveCapBuckets = market_cap_buckets.filter((b) => b.weight_pct > 0);
  const gapPx = positiveCapBuckets.length > 1 ? 2.5 : 0;

  let cumulativeOffset = 0;
  const donutSegments = positiveCapBuckets.map((bucket) => {
    const rawLen = (bucket.weight_pct / 100) * circumference;
    const dashLen = Math.max(1.5, rawLen - gapPx);
    const segment = {
      ...bucket,
      dashArray: `${dashLen.toFixed(2)} ${circumference.toFixed(2)}`,
      dashOffset: (-cumulativeOffset).toFixed(2),
    };
    cumulativeOffset += rawLen;
    return segment;
  });

  const maxSectorPct = Math.max(
    1,
    ...sector_buckets.map((s) => s.weight_pct)
  );

  function toggleFilter(type: 'cap' | 'sector', value: string) {
    if (activeFilter?.type === type && activeFilter.value === value) {
      onFilterChange(null);
    } else {
      onFilterChange({ type, value });
    }
  }

  return (
    <section aria-label="Portfolio composition" className="mt-6 space-y-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400">
          Portfolio Composition
        </h2>
        <p className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
          Current weights · Classification: {classification_label}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Market-Cap Allocation Donut */}
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-5 lg:col-span-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
              Market-Cap Allocation
            </h3>
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              Click to filter
            </span>
          </div>

          <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row sm:items-center">
            <div className="relative h-[168px] w-[168px] shrink-0">
              <svg
                viewBox="0 0 168 168"
                className="h-full w-full -rotate-90"
                role="img"
                aria-label="Market-cap allocation donut chart"
              >
                <circle
                  cx="84"
                  cy="84"
                  r={radius}
                  fill="none"
                  strokeWidth="18"
                  className="stroke-zinc-100 dark:stroke-zinc-800"
                />
                {donutSegments.map((seg) => {
                  const palette =
                    CAP_COLOR_CLASSES[seg.label] ??
                    CAP_COLOR_CLASSES.Unclassified;
                  const isActive =
                    activeFilter?.type === 'cap' &&
                    activeFilter.value === seg.label;
                  const isDimmed =
                    activeFilter !== null &&
                    !(
                      activeFilter.type === 'cap' &&
                      activeFilter.value === seg.label
                    );
                  return (
                    <circle
                      key={seg.label}
                      cx="84"
                      cy="84"
                      r={radius}
                      fill="none"
                      strokeWidth={isActive ? 22 : 18}
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isActive}
                      aria-label={`Filter by ${seg.label} (${seg.weight_pct.toFixed(1)}%, ${seg.count} stock${seg.count === 1 ? '' : 's'})`}
                      onClick={() => toggleFilter('cap', seg.label)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleFilter('cap', seg.label);
                        }
                      }}
                      className={`${palette.stroke} cursor-pointer transition-all duration-150 focus:outline-none ${
                        isDimmed ? 'opacity-35' : 'opacity-100'
                      }`}
                    >
                      <title>
                        {seg.label}: {seg.weight_pct.toFixed(1)}% ({seg.count}{' '}
                        stock{seg.count === 1 ? '' : 's'})
                      </title>
                    </circle>
                  );
                })}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                  {total_holdings}
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  stock{total_holdings === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            <div className="w-full min-w-0 space-y-1.5">
              {market_cap_buckets.map((bucket) => {
                const palette =
                  CAP_COLOR_CLASSES[bucket.label] ??
                  CAP_COLOR_CLASSES.Unclassified;
                const isActive =
                  activeFilter?.type === 'cap' &&
                  activeFilter.value === bucket.label;
                return (
                  <button
                    key={bucket.label}
                    type="button"
                    aria-pressed={isActive}
                    disabled={bucket.count === 0}
                    onClick={() => toggleFilter('cap', bucket.label)}
                    className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-default disabled:opacity-45 sm:min-h-0 ${
                      isActive
                        ? 'border-zinc-900 bg-zinc-50 font-medium text-zinc-950 dark:border-zinc-300 dark:bg-zinc-800/80 dark:text-zinc-50'
                        : 'border-transparent hover:border-zinc-200 hover:bg-zinc-50/70 dark:hover:border-zinc-800 dark:hover:bg-zinc-800/40'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`h-2.5 w-2.5 shrink-0 rounded-sm ${palette.dot}`}
                      />
                      <span className="truncate text-zinc-800 dark:text-zinc-200">
                        {bucket.label}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-zinc-600 dark:text-zinc-300">
                      {bucket.weight_pct.toFixed(1)}%{' '}
                      <span className="text-zinc-400 dark:text-zinc-500">
                        ({bucket.count})
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sector Allocation Ranked Horizontal Bars */}
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-5 lg:col-span-7 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
              Sector Allocation
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
              {sector_buckets.length} sector
              {sector_buckets.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="mt-3.5 space-y-1.5">
            {sector_buckets.map((sec) => {
              const barWidth = Math.max(
                2,
                Math.min(100, (sec.weight_pct / maxSectorPct) * 100)
              );
              const isActive =
                activeFilter?.type === 'sector' &&
                activeFilter.value === sec.label;
              const isDimmed =
                activeFilter !== null &&
                !(
                  activeFilter.type === 'sector' &&
                  activeFilter.value === sec.label
                );

              return (
                <button
                  key={sec.label}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => toggleFilter('sector', sec.label)}
                  className={`block min-h-[40px] w-full rounded-lg border px-2.5 py-2 text-left transition-all sm:min-h-0 ${
                    isActive
                      ? 'border-zinc-900 bg-zinc-50 dark:border-zinc-300 dark:bg-zinc-800/80'
                      : 'border-transparent hover:border-zinc-200 hover:bg-zinc-50/70 dark:hover:border-zinc-800 dark:hover:bg-zinc-800/40'
                  } ${isDimmed ? 'opacity-55' : 'opacity-100'}`}
                >
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="min-w-0 truncate font-medium text-zinc-800 dark:text-zinc-200">
                      {sec.label}
                    </span>
                    <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-zinc-700 dark:text-zinc-300">
                      {sec.weight_pct.toFixed(1)}%{' '}
                      <span className="text-zinc-400 dark:text-zinc-500">
                        · {sec.count} stock{sec.count === 1 ? '' : 's'}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        sec.label === 'Unclassified'
                          ? 'bg-zinc-300 dark:bg-zinc-600'
                          : isActive
                            ? 'bg-emerald-600 dark:bg-emerald-400'
                            : 'bg-zinc-800 dark:bg-zinc-300'
                      }`}
                      style={{ width: `${barWidth.toFixed(1)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
