'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { PreviewItemResponse } from '@/app/api/portfolios/preview/route';
import {
  formatDisplayDate,
  formatModelLabel,
  formatTimestampCompact,
} from '@/lib/format';
import {
  formatProviderLabel,
  type AvailableModelsResult,
  type LlmProvider,
} from '@/lib/llm/models';
import { parseManualPortfolioJson } from '@/lib/portfolios/manual-json';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';

const SAMPLE_MANUAL_JSON = `[
  { "symbol": "CDSL", "weight_pct": 25, "rationale": "Debt-free monopoly depository." },
  { "symbol": "MCX", "weight_pct": 25, "rationale": "Net-cash commodity exchange." },
  { "symbol": "IEX", "weight_pct": 25, "rationale": "Zero-debt power exchange." },
  { "symbol": "DATAPATTNS", "weight_pct": 25, "rationale": "Cash-rich defense electronics." }
]`;

interface AdminClientProps {
  initialPortfolios: AdminPortfolioListItem[];
  initialLastSyncAt: string | null;
  configuredProviders: LlmProvider[];
  initialAvailableModels: AvailableModelsResult | null;
  passwordGateEnabled: boolean;
}

export function AdminClient({
  initialPortfolios,
  initialLastSyncAt,
  configuredProviders,
  initialAvailableModels,
  passwordGateEnabled,
}: AdminClientProps) {
  const router = useRouter();

  const emptyModelsResult: AvailableModelsResult = {
    models: [],
    configuredProviders,
    providerStatus: [],
    warnings: [],
  };

  // Section 1: Add Portfolio
  const [availableModels, setAvailableModels] = useState<AvailableModelsResult>(
    initialAvailableModels ?? emptyModelsResult
  );
  const [loadingModels, setLoadingModels] = useState<boolean>(
    configuredProviders.length > 0 && initialAvailableModels === null
  );
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [promptText, setPromptText] = useState('');
  const [selectedModels, setSelectedModels] = useState<string[]>(() =>
    initialAvailableModels && initialAvailableModels.models.length > 0
      ? [initialAvailableModels.models[0].id]
      : []
  );
  const [showManual, setShowManual] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualPromptText, setManualPromptText] = useState('');
  const [manualModelId, setManualModelId] = useState('gemini-4-neon');
  const [manualJsonText, setManualJsonText] = useState('');

  // Section 2: Preview & Lock
  const [loadingMode, setLoadingMode] = useState<'api' | 'manual' | null>(null);
  const [previews, setPreviews] = useState<PreviewItemResponse[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const [lockingModelId, setLockingModelId] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);

  // Section 3: Manage & Sync
  const [portfolios, setPortfolios] =
    useState<AdminPortfolioListItem[]>(initialPortfolios);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(
    initialLastSyncAt
  );
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(
    null
  );
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function applyModelsPayload(next: AvailableModelsResult) {
    setAvailableModels(next);
    setSelectedModels((prev) => {
      const validIds = new Set(next.models.map((m) => m.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return next.models.length > 0 ? [next.models[0].id] : [];
    });
  }

  useEffect(() => {
    if (configuredProviders.length === 0 || initialAvailableModels !== null) {
      return;
    }
    let cancelled = false;
    async function loadModelsOnMount() {
      try {
        const res = await fetch('/api/llm/models', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const next = (await res.json()) as AvailableModelsResult;
        if (!cancelled) {
          applyModelsPayload(next);
        }
      } catch {
        if (!cancelled) {
          setApiError('Unable to check available LLM keys.');
        }
      } finally {
        if (!cancelled) {
          setLoadingModels(false);
        }
      }
    }
    void loadModelsOnMount();
    return () => {
      cancelled = true;
    };
  }, [configuredProviders.length, initialAvailableModels]);

  function toggleModel(modelId: string) {
    setSelectedModels((prev) =>
      prev.includes(modelId)
        ? prev.filter((id) => id !== modelId)
        : [...prev, modelId]
    );
  }

  async function handleRefreshModels() {
    setRefreshingModels(true);
    setApiError(null);
    try {
      const res = await fetch('/api/llm/models?refresh=1', {
        cache: 'no-store',
      });
      if (!res.ok) {
        setApiError('Failed to check available models.');
        return;
      }
      const next = (await res.json()) as AvailableModelsResult;
      applyModelsPayload(next);
    } catch {
      setApiError('Network error while checking available models.');
    } finally {
      setRefreshingModels(false);
      setLoadingModels(false);
    }
  }

  async function handleGenerateSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setApiError(null);
    setLockError(null);

    if (availableModels.models.length === 0) {
      setApiError(
        'No LLM API keys configured on the server. Add a provider key or paste JSON manually below.'
      );
      return;
    }
    if (!promptText.trim()) {
      setApiError('Enter an investment prompt first.');
      return;
    }
    if (selectedModels.length === 0) {
      setApiError('Select at least one model.');
      return;
    }

    const providers: Record<string, LlmProvider> = {};
    const apiModels: Record<string, string> = {};
    for (const modelId of selectedModels) {
      const hit = availableModels.models.find((m) => m.id === modelId);
      if (hit) {
        providers[modelId] = hit.provider;
        apiModels[modelId] = hit.apiModel;
      }
    }

    setLoadingMode('api');
    try {
      const res = await fetch('/api/portfolios/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'api',
          prompt_text: promptText.trim(),
          models: selectedModels,
          providers,
          api_models: apiModels,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        previews?: PreviewItemResponse[];
      };
      if (!res.ok) {
        setApiError(body.error ?? 'Failed to generate portfolio preview.');
      } else {
        setPreviews(body.previews ?? []);
        setActivePreviewIdx(0);
      }
    } catch {
      setApiError('Network error while generating portfolio.');
    } finally {
      setLoadingMode(null);
    }
  }

  async function handleManualValidate() {
    setManualError(null);
    setLockError(null);

    let parsed: ReturnType<typeof parseManualPortfolioJson>;
    try {
      parsed = parseManualPortfolioJson(manualJsonText);
    } catch (err) {
      setManualError(
        err instanceof Error ? err.message : 'Invalid JSON payload.'
      );
      return;
    }

    const effectivePrompt =
      manualPromptText.trim() ||
      parsed.prompt_text ||
      promptText.trim() ||
      manualTitle.trim() ||
      parsed.title ||
      'Manual JSON import';
    const effectiveModel =
      manualModelId.trim() || parsed.model_id || 'manual-import';
    const effectiveTitle = (
      manualTitle.trim() ||
      parsed.title ||
      effectivePrompt
    ).slice(0, 140);

    setLoadingMode('manual');
    try {
      const res = await fetch('/api/portfolios/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'manual',
          title: effectiveTitle,
          prompt_text: effectivePrompt,
          model_id: effectiveModel,
          model_provider: effectiveModel.toLowerCase().includes('claude')
            ? 'anthropic'
            : effectiveModel.toLowerCase().includes('gemini')
              ? 'google'
              : 'manual',
          holdings: parsed.holdings,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        previews?: PreviewItemResponse[];
      };
      if (!res.ok) {
        setManualError(body.error ?? 'Failed to validate manual JSON.');
      } else {
        setPreviews(body.previews ?? []);
        setActivePreviewIdx(0);
      }
    } catch {
      setManualError('Network error while validating JSON.');
    } finally {
      setLoadingMode(null);
    }
  }

  async function handleLockPortfolio(
    item: Extract<PreviewItemResponse, { status: 'ok' }>
  ) {
    if (lockingModelId) return;
    setLockingModelId(item.model_id);
    setLockError(null);
    const p = item.preview;

    try {
      const res = await fetch('/api/portfolios/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: p.title,
          prompt_text: p.prompt_text,
          model_id: p.model_id,
          model_provider: p.model_provider,
          web_search_enabled: p.web_search_enabled,
          generation_mode: p.generation_mode,
          t0_price_date: p.t0_price_date,
          benchmark_symbol: p.benchmark_symbol,
          benchmark_entry_price: p.benchmark_entry_price,
          rejected_symbols: p.rejected_symbols,
          holdings: p.valid_holdings.map((h) => ({
            symbol: h.symbol,
            yf_ticker: h.yf_ticker,
            company_name: h.company_name,
            weight_pct: h.weight_pct,
            entry_price: h.entry_price,
            units: h.units,
            rationale: h.rationale,
          })),
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        portfolio?: { slug: string };
      };
      if (!res.ok || !body.portfolio) {
        setLockError(body.error ?? 'Failed to lock portfolio.');
        setLockingModelId(null);
        return;
      }

      router.push(`/portfolio/${body.portfolio.slug}`);
      router.refresh();
    } catch {
      setLockError('Network error while locking portfolio.');
      setLockingModelId(null);
    }
  }

  async function handleRefreshPrices() {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/sync/prices', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        sync?: {
          tickersSucceeded: number;
          rowsUpserted: number;
          latestTradeDate: string | null;
        };
      };
      if (!res.ok) {
        setSyncMessage(body.error ?? 'Price refresh failed.');
      } else {
        setLastSyncAt(new Date().toISOString());
        setSyncMessage(
          `Synced ${body.sync?.tickersSucceeded ?? 0} tickers (${body.sync?.rowsUpserted ?? 0} bars).`
        );
      }
    } catch {
      setSyncMessage('Network error during price refresh.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleDelete(slug: string) {
    if (deletingSlug) return;
    setDeletingSlug(slug);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/portfolios/${slug}`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDeleteError(body.error ?? `Failed to delete "${slug}".`);
        return;
      }
      setPortfolios((prev) => prev.filter((p) => p.slug !== slug));
      setConfirmDeleteSlug(null);
    } catch {
      setDeleteError('Network error while deleting portfolio.');
    } finally {
      setDeletingSlug(null);
    }
  }

  async function handleSignOut() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  const activePreview = previews[activePreviewIdx];

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto max-w-2xl space-y-12 px-6 py-12">
        {/* Top Navigation */}
        <header className="flex items-center justify-between border-b border-[#EAEAEA] pb-5">
          <div>
            <Link
              href="/"
              className="text-xs text-[#6B7280] transition-colors hover:text-[#111111]"
            >
              ← Back to comparison
            </Link>
            <h1 className="mt-2 text-lg font-medium tracking-tight text-[#111111]">
              Admin
            </h1>
          </div>
          {passwordGateEnabled ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="text-xs text-[#6B7280] hover:text-[#111111]"
            >
              Sign out
            </button>
          ) : null}
        </header>

        {/* Section 1: Add Portfolio */}
        <section className="space-y-5">
          <h2 className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
            Add Portfolio
          </h2>

          <form onSubmit={handleGenerateSubmit} className="space-y-4">
            <textarea
              rows={4}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="Find 20 smallcap companies which have low debt, high growth and high profits."
              aria-label="Investment prompt"
              className="w-full rounded border border-[#EAEAEA] bg-white p-3.5 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
            />

            {loadingModels ? (
              <div
                aria-label="Loading available models"
                className="space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <div className="h-7 w-28 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
                  <div className="h-7 w-32 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
                  <div className="h-7 w-24 animate-pulse rounded border border-[#EAEAEA] bg-[#FAFAFA]" />
                </div>
                <p className="text-xs text-[#9CA3AF]">
                  Checking configured keys (
                  {configuredProviders.map(formatProviderLabel).join(', ')})...
                </p>
              </div>
            ) : configuredProviders.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#EAEAEA] bg-[#FAFAFA] px-3 py-2.5 text-xs text-[#6B7280]">
                <span>
                  No LLM API keys configured (GEMINI_API_KEY, ANTHROPIC_API_KEY,
                  OPENROUTER_API_KEY, or OPENAI_API_KEY). Add one to generate
                  via API, or paste JSON manually below.
                </span>
                <button
                  type="button"
                  disabled={refreshingModels}
                  onClick={handleRefreshModels}
                  className="shrink-0 underline underline-offset-4 hover:text-[#111111] disabled:opacity-50"
                >
                  {refreshingModels ? 'Checking...' : 'Recheck keys'}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {availableModels.models.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {availableModels.models.map((preset) => {
                      const checked = selectedModels.includes(preset.id);
                      return (
                        <button
                          key={`${preset.provider}-${preset.id}`}
                          type="button"
                          title={`${formatProviderLabel(preset.provider)} · ${preset.apiModel}`}
                          onClick={() => toggleModel(preset.id)}
                          className={`rounded border px-3 py-1.5 text-xs transition-colors ${
                            checked
                              ? 'border-[#111111] bg-[#111111] text-white'
                              : 'border-[#EAEAEA] bg-white text-[#6B7280] hover:border-[#111111] hover:text-[#111111]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {availableModels.providerStatus.map((ps) => (
                    <span
                      key={ps.provider}
                      className={
                        ps.ok ? 'text-[#6B7280]' : 'text-[#B91C1C]'
                      }
                    >
                      {formatProviderLabel(ps.provider)} ·{' '}
                      {ps.ok
                        ? `OK (${ps.modelCount} model${ps.modelCount === 1 ? '' : 's'})`
                        : `Error: ${ps.error ?? 'Lookup failed'}`}
                    </span>
                  ))}
                  <button
                    type="button"
                    disabled={refreshingModels || loadingMode !== null}
                    onClick={handleRefreshModels}
                    className="text-[#9CA3AF] underline underline-offset-4 hover:text-[#111111] disabled:opacity-50"
                  >
                    {refreshingModels ? 'Checking...' : 'Recheck keys'}
                  </button>
                </div>
              </div>
            )}

            {apiError ? (
              <p className="text-xs text-[#B91C1C]">{apiError}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="submit"
                disabled={
                  loadingMode !== null ||
                  loadingModels ||
                  availableModels.models.length === 0
                }
                className="h-9 rounded bg-[#111111] px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {loadingMode === 'api'
                  ? 'Generating & Verifying...'
                  : 'Generate Portfolio'}
              </button>
            </div>
          </form>

          {/* Collapsible Manual JSON Import */}
          <div>
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="text-xs text-[#6B7280] underline underline-offset-4 hover:text-[#111111]"
            >
              Or paste JSON manually
            </button>

            {showManual ? (
              <div className="mt-4 space-y-3 rounded border border-[#EAEAEA] bg-[#FAFAFA] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Portfolio title (optional)"
                    aria-label="Portfolio title"
                    className="h-8 rounded border border-[#EAEAEA] bg-white px-2.5 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={manualModelId}
                    onChange={(e) => setManualModelId(e.target.value)}
                    placeholder="Model name (e.g. gemini-4-neon)"
                    aria-label="Model name"
                    className="h-8 rounded border border-[#EAEAEA] bg-white px-2.5 font-mono text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                  />
                </div>

                <textarea
                  rows={2}
                  value={manualPromptText}
                  onChange={(e) => setManualPromptText(e.target.value)}
                  placeholder="Verbatim prompt (optional — defaults to title if omitted)"
                  aria-label="Manual prompt text"
                  className="w-full rounded border border-[#EAEAEA] bg-white p-2.5 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                />

                <textarea
                  rows={6}
                  value={manualJsonText}
                  onChange={(e) => setManualJsonText(e.target.value)}
                  placeholder='Paste JSON array or { "title": "...", "holdings": [{ "symbol": "CDSL", "weight_pct": 25, "rationale": "..." }] }'
                  aria-label="Manual JSON holdings"
                  className="w-full rounded border border-[#EAEAEA] bg-white p-2.5 font-mono text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                />

                {manualError ? (
                  <p className="text-xs text-[#B91C1C]">{manualError}</p>
                ) : null}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={loadingMode !== null}
                    onClick={handleManualValidate}
                    className="h-8 rounded border border-[#EAEAEA] bg-white px-3 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
                  >
                    {loadingMode === 'manual'
                      ? 'Validating...'
                      : 'Validate JSON'}
                  </button>
                  <button
                    type="button"
                    disabled={loadingMode !== null}
                    onClick={() => {
                      setManualJsonText(SAMPLE_MANUAL_JSON);
                      setManualError(null);
                    }}
                    className="text-xs text-[#6B7280] underline underline-offset-4 hover:text-[#111111] disabled:opacity-50"
                  >
                    Load example
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {/* Section 2: Preview & Lock (Hidden Until Generated/Parsed) */}
        {previews.length > 0 ? (
          <section className="space-y-4 border-t border-[#EAEAEA] pt-10">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                Preview &amp; Lock
              </h2>
              {previews.length > 1 ? (
                <div className="flex flex-wrap gap-2">
                  {previews.map((item, idx) => (
                    <button
                      key={`${item.model_id}-${idx}`}
                      type="button"
                      onClick={() => setActivePreviewIdx(idx)}
                      className={`text-xs ${
                        idx === activePreviewIdx
                          ? 'font-medium text-[#111111] underline underline-offset-4'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      {availableModels.models.find(
                        (m) => m.id === item.model_id
                      )?.label ?? formatModelLabel(item.model_id)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {activePreview?.status === 'error' ? (
              <p className="text-xs text-[#B91C1C]">
                {activePreview.model_id}: {activePreview.error}
              </p>
            ) : activePreview?.status === 'ok' ? (
              <div className="space-y-4">
                {activePreview.note ? (
                  <p className="text-xs text-[#6B7280]">{activePreview.note}</p>
                ) : null}
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-[#111111]">
                    {activePreview.preview.title}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-[#6B7280]">
                    T0: {formatDisplayDate(activePreview.preview.t0_price_date)} ·
                    Weight sum:{' '}
                    {activePreview.preview.weight_validation.sumPct.toFixed(2)}%
                  </p>
                </div>

                {activePreview.preview.rejected_symbols.length > 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    Omitted {activePreview.preview.rejected_symbols.length} ticker
                    {activePreview.preview.rejected_symbols.length === 1 ? '' : 's'}{' '}
                    without Yahoo Finance .NS EOD data (
                    {activePreview.preview.rejected_symbols
                      .map((r) => r.symbol)
                      .join(', ')}
                    ); remaining weights normalized pro-rata to 100.00%.
                  </p>
                ) : null}

                <div className="max-h-80 overflow-y-auto border-y border-[#EAEAEA]">
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 border-b border-[#EAEAEA] bg-white text-[11px] uppercase tracking-wider text-[#9CA3AF]">
                      <tr>
                        <th className="py-2.5 pr-3 text-left font-medium">
                          Ticker
                        </th>
                        <th className="px-3 py-2.5 text-left font-medium">
                          Company
                        </th>
                        <th className="px-3 py-2.5 text-right font-medium">
                          Weight
                        </th>
                        <th className="py-2.5 pl-3 text-right font-medium">
                          EOD Close
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {activePreview.preview.valid_holdings.map((h) => (
                        <tr
                          key={h.symbol}
                          className="border-b border-[#EAEAEA] last:border-b-0"
                        >
                          <td className="py-2.5 pr-3 font-mono font-medium text-[#111111]">
                            {h.yf_ticker}
                          </td>
                          <td className="max-w-[200px] truncate px-3 py-2.5 text-[#6B7280]">
                            {h.company_name}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#111111]">
                            {h.weight_pct.toFixed(2)}%
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-[#111111]">
                            {h.entry_price.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {!activePreview.preview.can_lock ? (
                  <p className="text-xs text-[#B91C1C]">
                    {activePreview.preview.blocking_errors[0]}
                  </p>
                ) : null}

                {lockError ? (
                  <p className="text-xs text-[#B91C1C]">{lockError}</p>
                ) : null}

                <div className="flex items-center gap-4 pt-1">
                  <button
                    type="button"
                    disabled={
                      !activePreview.preview.can_lock ||
                      lockingModelId !== null
                    }
                    onClick={() => handleLockPortfolio(activePreview)}
                    className="h-9 rounded bg-[#111111] px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    {lockingModelId === activePreview.model_id
                      ? 'Locking...'
                      : 'Lock Portfolio'}
                  </button>
                  <button
                    type="button"
                    disabled={lockingModelId !== null}
                    onClick={() => {
                      setPreviews([]);
                      setLockError(null);
                    }}
                    className="text-xs text-[#6B7280] hover:text-[#111111] disabled:opacity-40"
                  >
                    Discard
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Section 3: Manage & Sync */}
        <section className="space-y-6 border-t border-[#EAEAEA] pt-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs tabular-nums text-[#6B7280]">
                Last EOD price sync: {formatTimestampCompact(lastSyncAt)}
              </p>
              {syncMessage ? (
                <p className="mt-1 text-xs text-[#6B7280]">{syncMessage}</p>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleRefreshPrices}
              disabled={syncing}
              className="h-8 rounded border border-[#EAEAEA] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:opacity-50"
            >
              {syncing ? 'Refreshing...' : 'Refresh Prices'}
            </button>
          </div>

          <div className="divide-y divide-[#EAEAEA] border-t border-[#EAEAEA]">
            {deleteError ? (
              <p className="py-3 text-xs text-[#B91C1C]">{deleteError}</p>
            ) : null}
            {portfolios.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <div className="min-w-0">
                  <Link
                    href={`/portfolio/${p.slug}`}
                    className="block truncate text-sm font-medium text-[#111111] hover:underline"
                  >
                    {p.title}
                  </Link>
                  <p className="mt-0.5 font-mono text-xs tabular-nums text-[#9CA3AF]">
                    {formatModelLabel(p.model_id)} ·{' '}
                    {formatDisplayDate(p.t0_price_date)} · {p.stocks_count}{' '}
                    stocks
                    {p.is_demo_seed ? ' · Demo' : ''}
                  </p>
                </div>

                <div className="shrink-0 text-xs">
                  {confirmDeleteSlug === p.slug ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingSlug === p.slug}
                        onClick={() => handleDelete(p.slug)}
                        className="font-medium text-[#B91C1C] hover:underline disabled:opacity-50"
                      >
                        {deletingSlug === p.slug ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSlug(null)}
                        className="text-[#6B7280] hover:text-[#111111]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingSlug !== null}
                      onClick={() => {
                        setDeleteError(null);
                        setConfirmDeleteSlug(p.slug);
                      }}
                      className="text-[#6B7280] transition-colors hover:text-[#B91C1C] disabled:opacity-40"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
