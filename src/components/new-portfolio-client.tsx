'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Globe,
  Lock,
  Play,
  ShieldAlert,
} from 'lucide-react';
import type { PreviewItemResponse } from '@/app/api/portfolios/preview/route';
import { TARGET_UNIVERSES, resolveBenchmarkByUniverse } from '@/lib/benchmarks';
import { formatInr } from '@/lib/format';
import { MODEL_PRESETS } from '@/lib/llm/models';

const SAMPLE_MANUAL_JSON = JSON.stringify(
  [
    {
      symbol: 'CDSL',
      weight_pct: 25,
      rationale: 'Debt-free monopoly depository compounding demat share.',
    },
    {
      symbol: 'MCX',
      weight_pct: 25,
      rationale: 'Net-cash commodity exchange scaling options operating leverage.',
    },
    {
      symbol: 'IEX',
      weight_pct: 25,
      rationale: 'Zero-debt power exchange sustaining high EBITDA margins.',
    },
    {
      symbol: 'DATAPATTNS',
      weight_pct: 25,
      rationale: 'Cash-rich defense electronics supplier with strong order backlog.',
    },
  ],
  null,
  2
);

export function NewPortfolioClient() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'api' | 'manual'>('api');

  // Shared Universe & Prompt state
  const [promptText, setPromptText] = useState(
    'Find 20 smallcap companies which have low debt, high growth and high profits.'
  );
  const [targetUniverse, setTargetUniverse] = useState('NIFTY SMALLCAP 250');

  // Tab 1: API mode state
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [selectedModels, setSelectedModels] = useState<string[]>([
    'gemini-4-neon',
  ]);
  const [customModelSlug, setCustomModelSlug] = useState('');
  const [screenerCsvText, setScreenerCsvText] = useState('');
  const [screenerFileName, setScreenerFileName] = useState<string | null>(null);

  // Tab 2: Manual JSON import state
  const [manualTitle, setManualTitle] = useState('Manual Deep Research Basket');
  const [manualModelId, setManualModelId] = useState('gemini-4-neon');
  const [manualProvider, setManualProvider] = useState('google');
  const [manualWebSearch, setManualWebSearch] = useState(true);
  const [manualJsonText, setManualJsonText] = useState(SAMPLE_MANUAL_JSON);

  // Shared Pre-Lock Validation Preview state
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [lockingModelId, setLockingModelId] = useState<string | null>(null);
  const [reconcileMode, setReconcileMode] = useState<'strict' | 'normalize'>(
    'strict'
  );
  const [previews, setPreviews] = useState<PreviewItemResponse[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const defaultBenchmark = resolveBenchmarkByUniverse(targetUniverse);

  function toggleModel(modelId: string) {
    setSelectedModels((prev) =>
      prev.includes(modelId)
        ? prev.filter((id) => id !== modelId)
        : [...prev, modelId]
    );
  }

  async function handleScreenerFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setScreenerCsvText('');
      setScreenerFileName(null);
      return;
    }
    setScreenerFileName(file.name);
    setScreenerCsvText(await file.text());
  }

  async function runPreview(nextReconcileMode: 'strict' | 'normalize' = reconcileMode) {
    setErrorMsg(null);
    setLoadingPreview(true);

    try {
      let payload: Record<string, unknown>;

      if (activeTab === 'api') {
        const models = [...selectedModels];
        if (customModelSlug.trim()) {
          models.push(customModelSlug.trim());
        }
        if (models.length === 0) {
          setErrorMsg('Select at least one model to generate a portfolio.');
          setLoadingPreview(false);
          return;
        }
        payload = {
          mode: 'api',
          prompt_text: promptText,
          target_universe: targetUniverse,
          benchmark_symbol: defaultBenchmark.yfTicker,
          web_search_enabled: webSearchEnabled,
          models,
          screener_csv_text: screenerCsvText.trim() || undefined,
          reconcile_mode: nextReconcileMode,
        };
      } else {
        let parsedHoldings: unknown;
        try {
          const parsed = JSON.parse(manualJsonText);
          parsedHoldings = Array.isArray(parsed)
            ? parsed
            : (parsed as { holdings?: unknown }).holdings;
          if (!Array.isArray(parsedHoldings)) {
            throw new Error('JSON must be an array or { "holdings": [...] }');
          }
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? `Invalid holdings JSON: ${err.message}`
              : 'Invalid holdings JSON'
          );
          setLoadingPreview(false);
          return;
        }

        payload = {
          mode: 'manual',
          title: manualTitle,
          prompt_text: promptText,
          model_id: manualModelId,
          model_provider: manualProvider,
          web_search_enabled: manualWebSearch,
          target_universe: targetUniverse,
          benchmark_symbol: defaultBenchmark.yfTicker,
          holdings: parsedHoldings,
          reconcile_mode: nextReconcileMode,
        };
      }

      const res = await fetch('/api/portfolios/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        previews?: PreviewItemResponse[];
      };

      if (!res.ok) {
        setErrorMsg(body.error ?? 'Preview validation failed.');
        setLoadingPreview(false);
        return;
      }

      setPreviews(body.previews ?? []);
      setActivePreviewIdx(0);
    } catch {
      setErrorMsg('Network error while generating portfolio preview.');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleReconcileToggle(nextMode: 'strict' | 'normalize') {
    setReconcileMode(nextMode);
    const active = previews[activePreviewIdx];
    if (!active || active.status !== 'ok') return;

    setLoadingPreview(true);
    setErrorMsg(null);
    try {
      const p = active.preview;
      const res = await fetch('/api/portfolios/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'manual',
          title: p.title,
          prompt_text: p.prompt_text,
          model_id: p.model_id,
          model_provider: p.model_provider,
          web_search_enabled: p.web_search_enabled,
          target_universe: p.target_universe,
          benchmark_symbol: p.benchmark_symbol,
          reconcile_mode: nextMode,
          holdings: p.valid_holdings.map((h) => ({
            symbol: h.symbol,
            weight_pct: h.original_weight_pct,
            rationale: h.rationale,
          })),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        previews?: PreviewItemResponse[];
        error?: string;
      };
      if (res.ok && body.previews?.[0]) {
        const updatedItem = body.previews[0];
        if (updatedItem.status === 'ok') {
          // Preserve audit records from original preview
          updatedItem.preview.rejected_symbols = p.rejected_symbols;
          updatedItem.preview.out_of_universe_symbols =
            p.out_of_universe_symbols;
          updatedItem.preview.generation_mode = p.generation_mode;
        }
        setPreviews((prev) =>
          prev.map((item, idx) =>
            idx === activePreviewIdx ? updatedItem : item
          )
        );
      } else {
        setErrorMsg(body.error ?? 'Failed to recalculate weights.');
      }
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleLockPortfolio(item: Extract<PreviewItemResponse, { status: 'ok' }>) {
    setLockingModelId(item.model_id);
    setErrorMsg(null);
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
          target_universe: p.target_universe,
          benchmark_symbol: p.benchmark_symbol,
          reconcile_mode: p.reconcile_mode,
          holdings: p.valid_holdings.map((h) => ({
            symbol: h.symbol,
            weight_pct: h.weight_pct,
            rationale: h.rationale,
          })),
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        portfolio?: { slug: string };
      };
      if (!res.ok || !body.portfolio) {
        setErrorMsg(body.error ?? 'Failed to lock portfolio.');
        setLockingModelId(null);
        return;
      }

      router.push(`/portfolio/${body.portfolio.slug}`);
      router.refresh();
    } catch {
      setErrorMsg('Network error while locking portfolio.');
      setLockingModelId(null);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setReconcileMode('strict');
    void runPreview('strict');
  }

  const activePreview = previews[activePreviewIdx];

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827]">
      <header className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F8F9FA]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Dashboard
            </Link>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-[#111827]">
                New Portfolio Benchmark
              </h1>
              <p className="text-xs text-[#6B7280]">
                Generate via frontier APIs or import manual JSON, verify .NS EOD closes, and lock T0 immutably.
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Input Workspace */}
          <section className="rounded-md border border-[#E5E7EB] bg-white p-5 lg:col-span-5">
            <div className="mb-4 inline-flex rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('api');
                  setErrorMsg(null);
                }}
                className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === 'api'
                    ? 'bg-white text-[#111827] shadow-2xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Run via API
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('manual');
                  setErrorMsg(null);
                }}
                className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === 'manual'
                    ? 'bg-white text-[#111827] shadow-2xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Manual JSON Import
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="target-universe"
                  className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                >
                  Target Universe &amp; Benchmark
                </label>
                <select
                  id="target-universe"
                  value={targetUniverse}
                  onChange={(e) => setTargetUniverse(e.target.value)}
                  className="mt-1.5 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
                >
                  {TARGET_UNIVERSES.map((u) => {
                    const b = resolveBenchmarkByUniverse(u);
                    return (
                      <option key={u} value={u}>
                        {u} → {b.yfTicker}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label
                  htmlFor="prompt-text"
                  className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                >
                  Verbatim Investment Prompt
                </label>
                <textarea
                  id="prompt-text"
                  required
                  rows={3}
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-[#E5E7EB] bg-white p-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
                />
              </div>

              {activeTab === 'api' ? (
                <>
                  <div className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <Globe className="h-3.5 w-3.5 text-[#111827]" />
                      <div>
                        <p className="text-xs font-medium text-[#111827]">
                          Web Search Grounding
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          Google Search / Anthropic web_search / OpenRouter :online
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWebSearchEnabled((v) => !v)}
                      className={`h-7 rounded border px-2.5 font-mono text-[11px] font-medium ${
                        webSearchEnabled
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                      }`}
                    >
                      {webSearchEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div>
                    <span className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Models (Run 1+ Side-by-Side)
                    </span>
                    <div className="mt-1.5 space-y-1.5">
                      {MODEL_PRESETS.map((preset) => (
                        <label
                          key={preset.id}
                          className="flex cursor-pointer items-center justify-between rounded border border-[#E5E7EB] px-2.5 py-2 text-xs hover:bg-[#F8F9FA]"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={selectedModels.includes(preset.id)}
                              onChange={() => toggleModel(preset.id)}
                              className="accent-[#111827]"
                            />
                            <span className="font-medium text-[#111827]">
                              {preset.label}
                            </span>
                          </span>
                          <span className="font-mono text-[11px] text-[#6B7280]">
                            {preset.provider}
                          </span>
                        </label>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={customModelSlug}
                      onChange={(e) => setCustomModelSlug(e.target.value)}
                      placeholder="Optional custom OpenRouter slug (e.g. deepseek/deepseek-r1)"
                      className="mt-2 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="screener-csv"
                      className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Optional Grounded Screener CSV
                    </label>
                    <input
                      id="screener-csv"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleScreenerFileChange}
                      className="mt-1.5 block w-full rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 py-1.5 text-xs text-[#111827] file:mr-2.5 file:rounded file:border file:border-[#E5E7EB] file:bg-white file:px-2 file:py-1 file:text-xs"
                    />
                    {screenerFileName ? (
                      <p className="mt-1 font-mono text-[11px] text-[#15803D]">
                        Attached: {screenerFileName} (api_grounded_csv)
                      </p>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="manual-title"
                        className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                      >
                        Portfolio Title
                      </label>
                      <input
                        id="manual-title"
                        type="text"
                        required
                        value={manualTitle}
                        onChange={(e) => setManualTitle(e.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="manual-model"
                        className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                      >
                        Model Name / Slug
                      </label>
                      <input
                        id="manual-model"
                        type="text"
                        required
                        value={manualModelId}
                        onChange={(e) => setManualModelId(e.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="manual-provider"
                        className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                      >
                        Provider
                      </label>
                      <input
                        id="manual-provider"
                        type="text"
                        value={manualProvider}
                        onChange={(e) => setManualProvider(e.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() => setManualWebSearch((v) => !v)}
                        className="h-8 w-full rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 font-mono text-[11px] text-[#111827]"
                      >
                        Web Search: {manualWebSearch ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="manual-json"
                        className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
                      >
                        JSON Holdings Array
                      </label>
                      <button
                        type="button"
                        onClick={() => setManualJsonText(SAMPLE_MANUAL_JSON)}
                        className="text-[11px] text-[#6B7280] underline hover:text-[#111827]"
                      >
                        Reset Sample
                      </button>
                    </div>
                    <textarea
                      id="manual-json"
                      required
                      rows={9}
                      value={manualJsonText}
                      onChange={(e) => setManualJsonText(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-2.5 font-mono text-[11px] text-[#111827] focus:border-[#111827] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {errorMsg ? (
                <p className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                  {errorMsg}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={loadingPreview}
                className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#111827] px-4 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {loadingPreview
                  ? 'Validating against NSE Master & Yahoo EOD...'
                  : activeTab === 'api'
                    ? 'Generate & Run Pre-Lock Preview'
                    : 'Validate & Run Pre-Lock Preview'}
              </button>
            </form>
          </section>

          {/* Right Column: Shared Pre-Lock Validation Preview */}
          <section className="rounded-md border border-[#E5E7EB] bg-white p-5 lg:col-span-7">
            <div className="border-b border-[#E5E7EB] pb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#111827]">
                Pre-Lock Validation Preview
              </h2>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Verifies NSE symbol master membership, fetches latest EOD .NS adjusted closes, audits hallucinations, and reconciles weights before T0 lock.
              </p>
            </div>

            {previews.length === 0 ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center text-center">
                <p className="text-xs font-medium text-[#111827]">
                  No preview generated yet
                </p>
                <p className="mt-1 max-w-sm text-xs text-[#6B7280]">
                  Run one or more models via API or paste structured holdings JSON on the left to inspect live EOD closes before locking T0.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {previews.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5 border-b border-[#E5E7EB] pb-3">
                    {previews.map((item, idx) => (
                      <button
                        key={`${item.model_id}-${idx}`}
                        type="button"
                        onClick={() => setActivePreviewIdx(idx)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-xs ${
                          idx === activePreviewIdx
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                        }`}
                      >
                        {item.model_id}{' '}
                        {item.status === 'error' ? '(Error)' : ''}
                      </button>
                    ))}
                  </div>
                ) : null}

                {activePreview?.status === 'error' ? (
                  <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#B91C1C]">
                    <p className="font-semibold">
                      Model {activePreview.model_id} failed:
                    </p>
                    <p className="mt-1">{activePreview.error}</p>
                  </div>
                ) : activePreview?.status === 'ok' ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-3.5">
                      <div>
                        <h3 className="text-sm font-semibold text-[#111827]">
                          {activePreview.preview.title}
                        </h3>
                        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6B7280]">
                          T0 EOD Date:{' '}
                          {activePreview.preview.t0_price_date ?? 'N/A'} · Benchmark:{' '}
                          {activePreview.preview.benchmark_symbol} · Capital:{' '}
                          {formatInr(activePreview.preview.initial_capital)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className="rounded border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-[#15803D]">
                          Valid: {activePreview.preview.valid_holdings.length}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 ${
                            activePreview.preview.rejected_symbols.length > 0
                              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                              : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                          }`}
                        >
                          Rejected:{' '}
                          {activePreview.preview.rejected_symbols.length}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 ${
                            activePreview.preview.out_of_universe_symbols
                              .length > 0
                              ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                              : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                          }`}
                        >
                          Out-of-Universe:{' '}
                          {activePreview.preview.out_of_universe_symbols.length}
                        </span>
                      </div>
                    </div>

                    {/* Weight Sum Reconciliation Control */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E5E7EB] p-3.5">
                      <div>
                        <p className="text-xs font-medium text-[#111827]">
                          Weight Sum Check:{' '}
                          <span className="font-mono tabular-nums">
                            {activePreview.preview.weight_validation.sumPct.toFixed(
                              2
                            )}
                            %
                          </span>{' '}
                          (Raw Valid Sum:{' '}
                          <span className="font-mono tabular-nums">
                            {activePreview.preview.raw_valid_weight_sum.toFixed(
                              2
                            )}
                            %
                          </span>
                          )
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {activePreview.preview.weight_validation.valid
                            ? 'Weights satisfy 100.00% ± 0.01% invariant.'
                            : 'Dropped tickers left weight sum outside 100.00% ± 0.01%. Choose abort/retry or pro-rata re-normalization.'}
                        </p>
                      </div>

                      <div className="inline-flex rounded border border-[#E5E7EB] bg-[#F8F9FA] p-0.5">
                        <button
                          type="button"
                          onClick={() => handleReconcileToggle('strict')}
                          className={`rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            activePreview.preview.reconcile_mode === 'strict'
                              ? 'bg-white text-[#111827] shadow-2xs'
                              : 'text-[#6B7280]'
                          }`}
                        >
                          Strict (Abort/Retry)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReconcileToggle('normalize')}
                          className={`rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            activePreview.preview.reconcile_mode === 'normalize'
                              ? 'bg-white text-[#111827] shadow-2xs'
                              : 'text-[#6B7280]'
                          }`}
                        >
                          Pro-Rata Normalize 100%
                        </button>
                      </div>
                    </div>

                    {/* Audit Warnings */}
                    {activePreview.preview.rejected_symbols.length > 0 ? (
                      <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Rejected / Unresolvable Tickers (
                          {activePreview.preview.rejected_symbols.length})
                        </div>
                        <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
                          {activePreview.preview.rejected_symbols.map((r) => (
                            <li key={r.symbol}>
                              {r.symbol} ({r.weight_pct.toFixed(2)}%) —{' '}
                              {r.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {activePreview.preview.out_of_universe_symbols.length >
                    0 ? (
                      <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Out-of-Universe Tickers (
                          {activePreview.preview.out_of_universe_symbols.length}
                          )
                        </div>
                        <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
                          {activePreview.preview.out_of_universe_symbols.map(
                            (o) => (
                              <li key={o.symbol}>
                                {o.symbol} ({o.weight_pct.toFixed(2)}%) — in [
                                {o.actual_indices.join(', ')}], requested{' '}
                                {o.target_universe}
                              </li>
                            )
                          )}
                        </ul>
                      </div>
                    ) : null}

                    {/* Resolved Holdings Preview Table */}
                    <div className="max-h-[320px] overflow-y-auto rounded-md border border-[#E5E7EB]">
                      <table className="w-full border-collapse text-xs">
                        <thead className="sticky top-0 border-b border-[#E5E7EB] bg-[#F8F9FA] text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                          <tr>
                            <th className="px-3 py-2 text-left">Ticker</th>
                            <th className="px-3 py-2 text-left">Yahoo .NS</th>
                            <th className="px-3 py-2 text-right">Weight %</th>
                            <th className="px-3 py-2 text-right">
                              Latest EOD
                            </th>
                            <th className="px-3 py-2 text-right">T0 Units</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activePreview.preview.valid_holdings.map((h) => (
                            <tr
                              key={h.symbol}
                              className="border-b border-[#E5E7EB] last:border-b-0"
                            >
                              <td className="px-3 py-2 font-mono font-medium text-[#111827]">
                                {h.symbol}
                                {!h.in_target_universe ? (
                                  <span className="ml-1.5 rounded border border-[#FDE68A] bg-[#FFFBEB] px-1 py-0.5 text-[10px] text-[#92400E]">
                                    Out
                                  </span>
                                ) : null}
                              </td>
                              <td className="px-3 py-2 font-mono text-[#6B7280]">
                                {h.yf_ticker}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#111827]">
                                {h.weight_pct.toFixed(2)}%
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#111827]">
                                {h.entry_price.toFixed(2)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#6B7280]">
                                {h.units.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Lock Action */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3">
                      <div className="flex items-center gap-1.5 text-xs text-[#6B7280]">
                        {activePreview.preview.can_lock ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                            <span>
                              Ready for immutable T0 lock at latest EOD close.
                            </span>
                          </>
                        ) : (
                          <span className="text-[#B91C1C]">
                            {activePreview.preview.blocking_errors[0]}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={
                          !activePreview.preview.can_lock ||
                          lockingModelId === activePreview.model_id
                        }
                        onClick={() => handleLockPortfolio(activePreview)}
                        className="inline-flex h-9 items-center gap-2 rounded-md bg-[#111827] px-4 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-40"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        {lockingModelId === activePreview.model_id
                          ? 'Locking Portfolio...'
                          : 'Lock Portfolio'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
