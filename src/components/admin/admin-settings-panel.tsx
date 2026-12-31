'use client';

import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AdminMetadataCard } from '@/components/admin-metadata-card';
import { formatTimestampCompact } from '@/lib/format';
import {
  formatProviderLabel,
  type AvailableModelsResult,
  type LlmProvider,
} from '@/lib/llm/models';
import type { AdminMetadataSummary } from '@/lib/market-data/metadata';

interface AdminSettingsPanelProps {
  lastSyncAt: string | null;
  syncingMode: 'sync' | 'rebackfill' | null;
  onSyncPrices: (forceBenchmarkRebackfill: boolean) => void;
  metadataSummary: AdminMetadataSummary | null;
  onMetadataSummaryChange: (summary: AdminMetadataSummary) => void;
  configuredProviders: LlmProvider[];
  availableModels: AvailableModelsResult;
  loadingModels: boolean;
  refreshingModels: boolean;
  onRecheckKeys: () => void;
  onUnauthorized: (res: Response) => boolean;
}

export function AdminSettingsPanel({
  lastSyncAt,
  syncingMode,
  onSyncPrices,
  metadataSummary,
  onMetadataSummaryChange,
  configuredProviders,
  availableModels,
  loadingModels,
  refreshingModels,
  onRecheckKeys,
  onUnauthorized,
}: AdminSettingsPanelProps) {
  const [confirmResetNifty, setConfirmResetNifty] = useState(false);

  return (
    <div className="space-y-4">
      {/* Card 1: EOD Market Data & Benchmark Sync */}
      <section className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              EOD Market Data &amp; Benchmark Sync
            </h2>
            <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              Last EOD sync: {formatTimestampCompact(lastSyncAt)}
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Automatic weekday EOD refresh runs via Vercel Cron — IN: 17:30 IST · US: 22:00 UTC.
            </p>
          </div>

          <button
            type="button"
            disabled={syncingMode !== null}
            onClick={() => onSyncPrices(false)}
            className="inline-flex min-h-[42px] w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-950 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-8 sm:min-h-0 sm:w-auto dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70"
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-3.5 w-3.5 ${syncingMode === 'sync' ? 'animate-spin' : ''}`}
            />
            <span>{syncingMode === 'sync' ? 'Syncing...' : 'Refresh Prices'}</span>
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
              Reset Nifty 500 Benchmark History
            </p>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Rebuilds the trailing 14-month <code className="font-mono text-[11px]">^CRSLDX</code>{' '}
              series directly from Yahoo Finance without altering locked holdings.
            </p>
          </div>

          {confirmResetNifty ? (
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={syncingMode !== null}
                onClick={() => {
                  setConfirmResetNifty(false);
                  onSyncPrices(true);
                }}
                className="min-h-[40px] rounded-lg bg-rose-700 px-3 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-rose-600"
              >
                {syncingMode === 'rebackfill' ? 'Resetting...' : 'Confirm Reset'}
              </button>
              <button
                type="button"
                disabled={syncingMode !== null}
                onClick={() => setConfirmResetNifty(false)}
                className="inline-flex min-h-[40px] items-center rounded-lg px-2.5 text-xs text-zinc-500 hover:text-zinc-950 sm:h-8 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={syncingMode !== null}
              onClick={() => setConfirmResetNifty(true)}
              className="min-h-[40px] w-full shrink-0 rounded-lg border border-rose-200/80 bg-rose-50/50 px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100/70 disabled:opacity-50 sm:h-8 sm:min-h-0 sm:w-auto dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
            >
              Reset Nifty 500
            </button>
          )}
        </div>
      </section>

      {/* Card 2: Market-Cap & AMFI Classification */}
      <AdminMetadataCard
        initialSummary={metadataSummary}
        onUnauthorized={onUnauthorized}
        onSummaryChange={onMetadataSummaryChange}
        variant="card"
      />

      {/* Card 3: LLM Provider Status */}
      <section className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              LLM Provider Status
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Read-only health check for configured API keys and discovered models.
            </p>
          </div>
          <button
            type="button"
            disabled={refreshingModels || loadingModels}
            onClick={onRecheckKeys}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-8 sm:min-h-0 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:shadow-none dark:hover:border-zinc-700"
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-3 w-3 ${refreshingModels ? 'animate-spin' : ''}`}
            />
            <span>{refreshingModels ? 'Checking...' : 'Recheck keys'}</span>
          </button>
        </div>

        <div className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800/70 dark:border-zinc-800">
          {configuredProviders.length === 0 ? (
            <p className="py-4 text-xs text-zinc-500 dark:text-zinc-400">
              No LLM API keys configured (GEMINI_API_KEY, ANTHROPIC_API_KEY,
              OPENROUTER_API_KEY, or OPENAI_API_KEY).
            </p>
          ) : loadingModels ? (
            <p className="py-4 text-xs text-zinc-400 dark:text-zinc-500">
              Checking configured keys (
              {configuredProviders.map(formatProviderLabel).join(', ')})...
            </p>
          ) : availableModels.providerStatus.length === 0 ? (
            <p className="py-4 text-xs text-zinc-500 dark:text-zinc-400">
              Configured: {configuredProviders.map(formatProviderLabel).join(', ')}
              . Click Recheck keys to verify live connectivity.
            </p>
          ) : (
            availableModels.providerStatus.map((ps) => (
              <div
                key={ps.provider}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      ps.ok ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                  />
                  <span className="font-medium text-zinc-950 dark:text-zinc-50">
                    {formatProviderLabel(ps.provider)}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-medium ring-1 ring-inset ${
                      ps.ok
                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-500/25'
                        : 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/25'
                    }`}
                  >
                    {ps.ok ? 'OK' : 'Error'}
                  </span>
                </div>

                <div className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                  {ps.ok
                    ? `${ps.modelCount} model${ps.modelCount === 1 ? '' : 's'} · ${ps.latencyMs}ms`
                    : (ps.error ?? 'Lookup failed')}
                </div>
              </div>
            ))
          )}
        </div>

        {availableModels.warnings.length > 0 ? (
          <ul className="mt-3 list-disc space-y-1 border-t border-zinc-100 pt-3 pl-4 text-xs text-amber-800 dark:border-zinc-800 dark:text-amber-300">
            {availableModels.warnings.map((w, idx) => (
              <li key={`${idx}-${w.slice(0, 20)}`}>{w}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
