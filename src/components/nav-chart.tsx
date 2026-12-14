'use client';

import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { NavHistoryPoint } from '@/lib/analytics/nav';

type RangeKey = '1M' | '3M' | '6M' | '1Y' | 'ALL';

const RANGE_DAYS: Record<Exclude<RangeKey, 'ALL'>, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
};

function subtractDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

interface NavChartProps {
  series: NavHistoryPoint[];
  portfolioLabel?: string;
  benchmarkLabel: string;
  height?: number;
}

export function NavChart({
  series,
  portfolioLabel = 'Portfolio NAV',
  benchmarkLabel,
  height = 280,
}: NavChartProps) {
  const [range, setRange] = useState<RangeKey>('ALL');

  const displayData = useMemo(() => {
    if (series.length === 0) return [];
    if (range === 'ALL') return series;

    const latestDate = series[series.length - 1].trade_date;
    const cutoff = subtractDays(latestDate, RANGE_DAYS[range]);
    const sliced = series.filter((pt) => pt.trade_date >= cutoff);
    if (sliced.length === 0) return series;

    // Rebase selected sub-window to 100.00 at window start for visual clarity
    const baseP = sliced[0].nav || 100;
    const baseB = sliced[0].benchmark_nav || 100;
    return sliced.map((pt) => ({
      trade_date: pt.trade_date,
      nav: Number(((pt.nav / baseP) * 100).toFixed(2)),
      benchmark_nav: Number(((pt.benchmark_nav / baseB) * 100).toFixed(2)),
    }));
  }, [series, range]);

  return (
    <div className="flex flex-col">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <span className="text-xs font-medium text-[#111827]">
            Portfolio NAV vs. Benchmark (Base 100)
          </span>
          <div className="flex items-center gap-3 text-[11px] text-[#6B7280]">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[2px] w-4 bg-[#111827]" />
              {portfolioLabel}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t-[1.5px] border-dashed border-[#9CA3AF]" />
              {benchmarkLabel}
            </span>
          </div>
        </div>

        <div className="inline-flex rounded border border-[#E5E7EB] bg-[#F8F9FA] p-0.5">
          {(['1M', '3M', '6M', '1Y', 'ALL'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className={`rounded-sm px-2 py-0.5 font-mono text-[11px] transition-colors ${
                range === key
                  ? 'bg-white font-medium text-[#111827] shadow-2xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      {displayData.length < 2 ? (
        <div
          className="flex items-center justify-center rounded border border-[#E5E7EB] bg-[#F8F9FA] text-xs text-[#6B7280]"
          style={{ height }}
        >
          Locked at T0 ({displayData[0]?.trade_date ?? 'N/A'}). Forward daily bars accumulate after next market close.
        </div>
      ) : (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={displayData}
              margin={{ top: 6, right: 8, bottom: 2, left: -12 }}
            >
              <CartesianGrid
                stroke="#E5E7EB"
                strokeDasharray="2 2"
                vertical={false}
              />
              <XAxis
                dataKey="trade_date"
                tick={{ fontSize: 10, fill: '#6B7280', fontFamily: 'var(--font-mono)' }}
                tickLine={false}
                axisLine={{ stroke: '#E5E7EB' }}
                minTickGap={36}
              />
              <YAxis
                domain={['auto', 'auto']}
                tick={{ fontSize: 10, fill: '#6B7280', fontFamily: 'var(--font-mono)' }}
                tickLine={false}
                axisLine={false}
                width={48}
                tickFormatter={(v: number) => v.toFixed(0)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E5E7EB',
                  borderRadius: '6px',
                  fontSize: '11px',
                  padding: '8px 10px',
                }}
                labelStyle={{
                  fontFamily: 'var(--font-mono)',
                  color: '#6B7280',
                  marginBottom: '4px',
                }}
                formatter={(value, name) => [
                  typeof value === 'number' ? value.toFixed(2) : String(value ?? ''),
                  name === 'nav' ? portfolioLabel : benchmarkLabel,
                ]}
              />
              <Line
                type="monotone"
                dataKey="nav"
                stroke="#111827"
                strokeWidth={1.75}
                dot={false}
                activeDot={{ r: 3, fill: '#111827' }}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="benchmark_nav"
                stroke="#9CA3AF"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                activeDot={{ r: 3, fill: '#6B7280' }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
