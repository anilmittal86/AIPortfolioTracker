'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import {
  formatDisplayDate,
  formatTimestampCompact,
} from '@/lib/format';
import { isActiveJobStatus, type GenerationJobItem } from '@/lib/jobs/types';
import type { ModelPreset } from '@/lib/llm/models';
import {
  formatCurrencyAmount,
  getMarketConfig,
  type MarketCode,
} from '@/lib/markets/registry';
import {
  applyManualTickerSubstitution,
  type PortfolioValidationPreview,
  type VerifiedTickerPayload,
} from '@/lib/portfolios/preview-helpers';
import type { UserPromptGroupItem } from '@/lib/portfolios/user-service';
import type { SingleTickerVerifyResult } from '@/lib/portfolios/validator';
import { cleanGroupDisplayTitle } from '@/lib/prompt-groups/helpers';

interface UserPromptRunnerProps {
  models: ModelPreset[];
  byokConnected: boolean;
  jobs: GenerationJobItem[];
  promptGroups: UserPromptGroupItem[];
  onOpenByokModal: () => void;
  onRefreshJobs: () => Promise<void>;
  onPortfolioLocked: (slug: string) => Promise<void>;
}

const POLL_INTERVAL_MS = 3000;

export function UserPromptRunner({
  models,
  byokConnected,
  jobs,
  promptGroups,
  onOpenByokModal,
  onRefreshJobs,
  onPortfolioLocked,
}: UserPromptRunnerProps) {
  const [market, setMarket] = useState<MarketCode>('IN');
  const [promptText, setPromptText] = useState('');
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>(() =>
    models.length > 0 ? [models[0].id] : []
  );
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [runNotice, setRunNotice] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  // Validation preview state
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PortfolioValidationPreview | null>(
    null
  );
  const [previewTitle, setPreviewTitle] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('NEW');
  const [newGroupTitle, setNewGroupTitle] = useState('');
  const [staleAcknowledged, setStaleAcknowledged] = useState(false);
  const [swapInputs, setSwapInputs] = useState<Record<string, string>>({});
  const [verifyingSymbol, setVerifyingSymbol] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [locking, setLocking] = useState(false);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => isActiveJobStatus(j.status)),
    [jobs]
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const id = setInterval(() => {
      void onRefreshJobs();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [hasActiveJobs, onRefreshJobs]);

  const matchingGroupsForPreview = useMemo(() => {
    if (!preview) return [];
    const pm = preview.market ?? 'IN';
    return promptGroups.filter((g) => g.market === pm);
  }, [promptGroups, preview]);

  function toggleModel(modelId: string) {
    setSelectedModelIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.length > 1 ? prev.filter((id) => id !== modelId) : prev;
      }
      if (prev.length >= 4) return prev;
      return [...prev, modelId];
    });
  }

  async function handleRunSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    const trimmedPrompt = promptText.trim();
    if (trimmedPrompt.length < 5) {
      setRunError('Prompt must be at least 5 characters.');
      return;
    }
    if (selectedModelIds.length === 0) {
      setRunError('Select at least one OpenRouter model.');
      return;
    }
    if (!byokConnected) {
      onOpenByokModal();
      return;
    }

    setSubmitting(true);
    setRunError(null);
    setRunNotice(null);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : undefined;
      const res = await fetch('/api/my/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: trimmedPrompt,
          models: selectedModelIds,
          market,
          web_search_enabled: webSearchEnabled,
          idempotency_key: idempotencyKey,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        jobs?: GenerationJobItem[];
      };
      if (res.status === 402 || body.code === 'BYOK_REQUIRED') {
        onOpenByokModal();
        setRunError(
          body.error ?? 'Connect your OpenRouter API key before running models.'
        );
        return;
      }
      if (!res.ok) {
        setRunError(body.error ?? 'Unable to queue generation job.');
        return;
      }
      setRunNotice(
        `Queued ${body.jobs?.length ?? selectedModelIds.length} job${(body.jobs?.length ?? selectedModelIds.length) === 1 ? '' : 's'}. Updates automatically every 3s.`
      );
      await onRefreshJobs();
    } catch {
      setRunError('Network error while starting run.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJobAction(
    jobId: string,
    action: 'cancel' | 'retry' | 'delete'
  ) {
    setBusyJobId(jobId);
    setRunError(null);
    try {
      const res =
        action === 'delete'
          ? await fetch(`/api/my/jobs/${encodeURIComponent(jobId)}`, {
              method: 'DELETE',
            })
          : await fetch(
              `/api/my/jobs/${encodeURIComponent(jobId)}/${action}`,
              { method: 'POST' }
            );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
      };
      if (res.status === 402 || body.code === 'BYOK_REQUIRED') {
        onOpenByokModal();
      }
      if (!res.ok) {
        setRunError(body.error ?? `Failed to ${action} job.`);
        return;
      }
      if (action === 'delete' && previewJobId === jobId) {
        setPreview(null);
        setPreviewJobId(null);
      }
      await onRefreshJobs();
    } catch {
      setRunError(`Network error while trying to ${action} job.`);
    } finally {
      setBusyJobId(null);
    }
  }

  function handleOpenPreview(job: GenerationJobItem) {
    if (!job.preview_json) return;
    const p = job.preview_json;
    setPreviewJobId(job.id);
    setPreview(p);
    setPreviewTitle(p.title || cleanGroupDisplayTitle(p.prompt_text, p.prompt_text));
    setNewGroupTitle(
      cleanGroupDisplayTitle(p.title || p.prompt_text, p.prompt_text)
    );
    const matching = promptGroups.filter(
      (g) =>
        g.market === (p.market ?? job.market) &&
        g.canonical_prompt.trim().toLowerCase() ===
          p.prompt_text.trim().toLowerCase()
    );
    setSelectedGroupId(matching[0]?.id ?? 'NEW');
    setStaleAcknowledged(false);
    setSwapInputs({});
    setPreviewError(null);
  }

  async function handleVerifySwap(omittedSymbol: string) {
    if (!preview) return;
    const candidate = (swapInputs[omittedSymbol] ?? '').trim();
    if (!candidate) return;

    setVerifyingSymbol(omittedSymbol);
    setPreviewError(null);
    try {
      const res = await fetch('/api/my/portfolios/verify-ticker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: candidate,
          benchmark_date: preview.t0_price_date ?? undefined,
          market: preview.market ?? 'IN',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as
        | SingleTickerVerifyResult
        | { error?: string };
      if (!res.ok) {
        setPreviewError(
          ('error' in body && body.error) || 'Ticker verification failed.'
        );
        return;
      }
      const verifyResult = body as SingleTickerVerifyResult;
      if (!verifyResult.ok) {
        setPreviewError(
          `${candidate.toUpperCase()}: ${verifyResult.reason}`
        );
        return;
      }
      const replacement: VerifiedTickerPayload = {
        symbol: verifyResult.symbol,
        yf_ticker: verifyResult.yf_ticker,
        company_name: verifyResult.company_name,
        entry_price: verifyResult.entry_price,
        price_date: verifyResult.price_date,
      };
      const updated = applyManualTickerSubstitution(
        preview,
        omittedSymbol,
        replacement
      );
      setPreview(updated);
      setStaleAcknowledged(false);
      setSwapInputs((prev) => {
        const next = { ...prev };
        delete next[omittedSymbol];
        return next;
      });
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to substitute ticker.'
      );
    } finally {
      setVerifyingSymbol(null);
    }
  }

  async function handleLockPortfolio() {
    if (!preview || !previewJobId || locking) return;
    if (preview.stale_warning && !staleAcknowledged) {
      setPreviewError(
        'Acknowledge the omitted-ticker warning below before locking.'
      );
      return;
    }

    setLocking(true);
    setPreviewError(null);
    try {
      const payload = {
        generation_job_id: previewJobId,
        title: previewTitle.trim() || preview.title,
        prompt_group_id: selectedGroupId !== 'NEW' ? selectedGroupId : null,
        new_prompt_group:
          selectedGroupId === 'NEW'
            ? {
                display_title:
                  newGroupTitle.trim() || previewTitle.trim() || preview.title,
              }
            : null,
        t0_price_date: preview.t0_price_date,
        benchmark_symbol: preview.benchmark_symbol,
        rejected_symbols: preview.rejected_symbols,
        holdings: preview.valid_holdings.map((h) => ({
          symbol: h.symbol,
          yf_ticker: h.yf_ticker,
          company_name: h.company_name,
          weight_pct: h.weight_pct,
          rationale: h.rationale,
          weight_rationale: h.weight_rationale ?? null,
          source_urls: h.source_urls ?? null,
        })),
      };

      const res = await fetch('/api/my/portfolios/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        portfolio?: { slug: string };
      };
      if (!res.ok || !body.portfolio?.slug) {
        setPreviewError(
          body.message ?? body.error ?? 'Failed to lock portfolio.'
        );
        return;
      }

      const lockedSlug = body.portfolio.slug;
      setPreview(null);
      setPreviewJobId(null);
      setRunNotice(`Portfolio locked (${lockedSlug}) and now tracking daily.`);
      await onPortfolioLocked(lockedSlug);
    } catch {
      setPreviewError('Network error while locking portfolio.');
    } finally {
      setLocking(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Run Prompt Card */}
      <section className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:p-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
        <form onSubmit={handleRunSubmit} className="space-y-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Run New Portfolio Prompt
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Select up to 4 OpenRouter models using your connected key.
              </p>
            </div>

            <div
              role="group"
              aria-label="Target market"
              className="inline-flex h-9 shrink-0 items-center self-start rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5 sm:self-auto dark:border-zinc-800 dark:bg-zinc-950"
            >
              {(
                [
                  { id: 'IN', label: 'India (NSE)' },
                  { id: 'US', label: 'US (NYSE/NASDAQ)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={market === opt.id}
                  onClick={() => setMarket(opt.id)}
                  className={`h-full rounded-md px-3 text-xs font-medium transition-colors ${
                    market === opt.id
                      ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={3}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder={
              market === 'US'
                ? 'Select 20 S&P 500 companies with strong free cash flow growth, high ROIC, and durable competitive moats.'
                : 'Build a portfolio of 25 Nifty 500 stocks offering growth at a reasonable price with low debt and strong cash flows.'
            }
            aria-label="Portfolio investment prompt"
            className="w-full resize-y rounded-lg border border-zinc-200 bg-white p-3 text-base leading-relaxed text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
          />

          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              OpenRouter Models ({selectedModelIds.length}/4 selected)
            </p>
            <div className="flex flex-wrap gap-2">
              {models.map((m) => {
                const selected = selectedModelIds.includes(m.id);
                const disabled = !selected && selectedModelIds.length >= 4;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => toggleModel(m.id)}
                    className={`min-h-[38px] rounded-lg border px-3 text-xs font-medium transition-colors disabled:opacity-40 sm:min-h-0 sm:py-1.5 ${
                      selected
                        ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              <input
                type="checkbox"
                checked={webSearchEnabled}
                onChange={(e) => setWebSearchEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-300 accent-zinc-950 dark:border-zinc-700 dark:accent-zinc-100"
              />
              <span>Web search enabled</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-zinc-950 px-5 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:min-h-0 sm:py-2 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {submitting
                ? 'Queueing...'
                : byokConnected
                  ? 'Run Models'
                  : 'Connect Key & Run'}
            </button>
          </div>

          {runError ? (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
              {runError}
            </p>
          ) : null}
          {runNotice ? (
            <p
              role="status"
              className="text-xs text-emerald-700 dark:text-emerald-400"
            >
              {runNotice}
            </p>
          ) : null}
        </form>
      </section>

      {/* Validation Preview Panel */}
      {preview ? (
        <section className="overflow-hidden rounded-xl border border-zinc-300 bg-white shadow-xs dark:border-zinc-700 dark:bg-zinc-900">
          <div className="flex items-start justify-between gap-3 border-b border-zinc-100 bg-zinc-50/70 px-4 py-3 sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/90">
            <div>
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Validation Preview · {preview.model_id}
              </h3>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                {preview.valid_holdings.length} / {preview.requested_count}{' '}
                valid · EOD {formatDisplayDate(preview.t0_price_date)} · Sum{' '}
                {preview.weight_validation.sumPct.toFixed(2)}%
              </p>
            </div>
            <button
              type="button"
              aria-label="Close preview"
              onClick={() => {
                setPreview(null);
                setPreviewJobId(null);
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                  Portfolio Title
                </label>
                <input
                  type="text"
                  value={previewTitle}
                  onChange={(e) => setPreviewTitle(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                  Prompt Group
                </label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  <option value="NEW">Create new private group</option>
                  {matchingGroupsForPreview.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.display_title} ({g.market})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedGroupId === 'NEW' ? (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                  New Group Title
                </label>
                <input
                  type="text"
                  value={newGroupTitle}
                  onChange={(e) => setNewGroupTitle(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50"
                />
              </div>
            ) : null}

            {preview.stale_warning ? (
              <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <p>{preview.stale_warning}</p>
                </div>
                <label className="mt-2 inline-flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={staleAcknowledged}
                    onChange={(e) => setStaleAcknowledged(e.target.checked)}
                    className="h-4 w-4 accent-amber-700"
                  />
                  <span>I reviewed the omitted tickers and want to lock anyway.</span>
                </label>
              </div>
            ) : null}

            {preview.rejected_symbols.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
                <p className="font-medium text-zinc-800 dark:text-zinc-200">
                  Omitted Tickers ({preview.rejected_symbols.length})
                </p>
                {preview.rejected_symbols.map((rej) => (
                  <div
                    key={rej.symbol}
                    className="flex flex-col gap-2 border-t border-zinc-200/60 pt-2 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                        {rej.symbol}
                      </span>{' '}
                      <span className="text-zinc-500 dark:text-zinc-400">
                        — {rej.reason}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <input
                        type="text"
                        placeholder="Substitute ticker"
                        value={swapInputs[rej.symbol] ?? ''}
                        onChange={(e) =>
                          setSwapInputs((prev) => ({
                            ...prev,
                            [rej.symbol]: e.target.value,
                          }))
                        }
                        className="h-9 w-32 rounded-md border border-zinc-200 bg-white px-2 font-mono text-base uppercase text-zinc-950 sm:h-7 sm:text-[11px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                      />
                      <button
                        type="button"
                        disabled={verifyingSymbol === rej.symbol}
                        onClick={() => void handleVerifySwap(rej.symbol)}
                        className="min-h-[36px] rounded-md border border-zinc-300 bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 sm:h-7 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        {verifyingSymbol === rej.symbol ? 'Checking...' : 'Swap'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {preview.universeCheck?.status === 'failed' ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-200/80 bg-rose-50/70 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200"
              >
                <p className="font-medium">
                  Universe Violation:{' '}
                  {preview.universeCheck.violations.length} stock(s) are not in{' '}
                  {preview.universeCheck.indexLabel} (
                  {preview.universeCheck.violations
                    .map((v) => v.ticker)
                    .join(', ')}
                  ). Locking is blocked.
                </p>
              </div>
            ) : preview.universeCheck?.status === 'roster_unavailable' ? (
              <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                Index roster for {preview.universeCheck.indexLabel} is not
                synced yet — membership check skipped.
              </div>
            ) : null}

            <div className="max-h-72 overflow-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-zinc-50 text-[10.5px] uppercase tracking-[0.06em] text-zinc-400 dark:bg-zinc-950 dark:text-zinc-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Ticker</th>
                    <th className="px-3 py-2 font-medium">Company</th>
                    <th className="px-3 py-2 text-right font-medium">Weight</th>
                    <th className="px-3 py-2 text-right font-medium">EOD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {preview.valid_holdings.map((h) => {
                    const isOutOfIndex = Boolean(
                      preview.universeCheck?.violations.some(
                        (v) =>
                          v.ticker.trim().toUpperCase() ===
                          h.symbol.trim().toUpperCase()
                      )
                    );
                    return (
                      <tr key={h.yf_ticker}>
                        <td className="px-3 py-2 font-mono font-medium text-zinc-950 dark:text-zinc-100">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{h.symbol}</span>
                            {isOutOfIndex ? (
                              <span className="rounded bg-rose-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-500/30">
                                Out of Index
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">
                          {h.company_name}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                          {h.weight_pct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                          {formatCurrencyAmount(
                            h.entry_price,
                            getMarketConfig(preview.market).code
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {previewError ? (
              <p
                role="alert"
                className="text-xs text-rose-700 dark:text-rose-400"
              >
                {previewError}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setPreviewJobId(null);
                }}
                className="min-h-[40px] px-3 text-xs text-zinc-500 hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Discard
              </button>
              <button
                type="button"
                title={
                  preview.universeCheck?.status === 'failed'
                    ? `Locking blocked: ${preview.universeCheck.violations.length} out-of-index ticker(s) for ${preview.universeCheck.indexLabel}`
                    : !preview.can_lock
                      ? preview.blocking_errors[0]
                      : undefined
                }
                disabled={
                  !preview.can_lock ||
                  preview.universeCheck?.status === 'failed' ||
                  locking
                }
                onClick={() => void handleLockPortfolio()}
                className="min-h-[44px] rounded-lg bg-zinc-950 px-5 text-xs font-medium text-white disabled:opacity-50 sm:min-h-0 sm:py-2 dark:bg-zinc-100 dark:text-zinc-950"
              >
                {locking ? 'Locking...' : 'Lock Portfolio'}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Jobs List */}
      {jobs.length > 0 ? (
        <section className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white dark:border-zinc-800/90 dark:bg-zinc-900">
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 sm:px-5 dark:border-zinc-800/80">
            <h3 className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              Recent Runs ({jobs.length})
            </h3>
            <button
              type="button"
              onClick={() => void onRefreshJobs()}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <RefreshCw
                className={`h-3 w-3 ${hasActiveJobs ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {jobs.map((job) => {
              const active = isActiveJobStatus(job.status);
              const busy = busyJobId === job.id;
              return (
                <div
                  key={job.id}
                  className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                        {job.model_id}
                      </span>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {getMarketConfig(job.market).label}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                          job.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : job.status === 'failed' ||
                                job.status === 'cancelled'
                              ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300'
                              : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300'
                        }`}
                      >
                        {job.status}
                      </span>
                      <span className="font-mono text-[10.5px] tabular-nums text-zinc-400">
                        {formatTimestampCompact(job.created_at)}
                      </span>
                    </div>
                    <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {job.prompt_text}
                    </p>
                    {job.progress_stage || job.error_message ? (
                      <p
                        className={`text-[11px] ${
                          job.error_message
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-zinc-400 dark:text-zinc-500'
                        }`}
                      >
                        {job.error_message ?? job.progress_stage}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    {job.status === 'completed' && job.preview_json ? (
                      <button
                        type="button"
                        onClick={() => handleOpenPreview(job)}
                        className="min-h-[38px] rounded-lg bg-zinc-950 px-3 text-xs font-medium text-white sm:h-7 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                      >
                        Open Preview
                      </button>
                    ) : null}
                    {active ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleJobAction(job.id, 'cancel')}
                        className="min-h-[38px] px-2 text-zinc-500 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Cancel
                      </button>
                    ) : (
                      <>
                        {job.status === 'failed' ||
                        job.status === 'cancelled' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleJobAction(job.id, 'retry')
                            }
                            className="min-h-[38px] px-2 text-zinc-600 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-300 dark:hover:text-zinc-100"
                          >
                            Retry
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'delete')}
                          className="min-h-[38px] px-2 text-zinc-400 hover:text-rose-700 disabled:opacity-50 sm:min-h-0 dark:hover:text-rose-400"
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
