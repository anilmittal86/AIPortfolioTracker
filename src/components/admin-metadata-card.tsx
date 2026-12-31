'use client';

import { useRef, useState, type FormEvent } from 'react';
import type { AdminMetadataSummary } from '@/lib/market-data/metadata';

interface AdminMetadataCardProps {
  initialSummary: AdminMetadataSummary | null;
  onUnauthorized?: (res: Response) => boolean;
  onSummaryChange?: (summary: AdminMetadataSummary) => void;
  variant?: 'card' | 'nested';
}

export function AdminMetadataCard({
  initialSummary,
  onUnauthorized,
  onSummaryChange,
  variant = 'card',
}: AdminMetadataCardProps) {
  const [summary, setSummary] = useState<AdminMetadataSummary | null>(
    initialSummary
  );
  const [largeCutoff, setLargeCutoff] = useState(
    String(initialSummary?.settings.large_cap_cutoff_cr ?? 106300)
  );
  const [midCutoff, setMidCutoff] = useState(
    String(initialSummary?.settings.mid_cap_cutoff_cr ?? 33500)
  );
  const [label, setLabel] = useState(
    initialSummary?.settings.cutoffs_label ?? 'AMFI Jul 2026'
  );
  const [usLargeCutoff, setUsLargeCutoff] = useState(
    String(initialSummary?.settings.us_large_cap_cutoff_bn ?? 22.7)
  );
  const [usMidCutoff, setUsMidCutoff] = useState(
    String(initialSummary?.settings.us_mid_cap_cutoff_bn ?? 8.0)
  );
  const [usLabel, setUsLabel] = useState(
    initialSummary?.settings.us_cutoffs_label ?? 'S&P 1500 Cutoffs'
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savingCutoffs, setSavingCutoffs] = useState(false);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [forceRefreshMeta, setForceRefreshMeta] = useState(false);
  const [amfiFile, setAmfiFile] = useState<File | null>(null);
  const [amfiPeriod, setAmfiPeriod] = useState('');
  const [applySuggestedCutoffs, setApplySuggestedCutoffs] = useState(true);
  const [uploadingAmfi, setUploadingAmfi] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSaveCutoffs(e: FormEvent) {
    e.preventDefault();
    if (savingCutoffs) return;
    setSavingCutoffs(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/settings/market-cap', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          large_cap_cutoff_cr: Number(largeCutoff),
          mid_cap_cutoff_cr: Number(midCutoff),
          cutoffs_label: label.trim(),
          us_large_cap_cutoff_bn: Number(usLargeCutoff),
          us_mid_cap_cutoff_bn: Number(usMidCutoff),
          us_cutoffs_label: usLabel.trim(),
        }),
      });
      if (onUnauthorized?.(res)) return;
      const body = (await res.json().catch(() => ({}))) as
        | AdminMetadataSummary
        | { error?: string };
      if (!res.ok || !('settings' in body)) {
        setError(
          'error' in body && body.error
            ? body.error
            : 'Failed to save market-cap cutoffs.'
        );
        return;
      }
      setSummary(body);
      onSummaryChange?.(body);
      setLargeCutoff(String(body.settings.large_cap_cutoff_cr));
      setMidCutoff(String(body.settings.mid_cap_cutoff_cr));
      setLabel(body.settings.cutoffs_label);
      setUsLargeCutoff(String(body.settings.us_large_cap_cutoff_bn ?? 22.7));
      setUsMidCutoff(String(body.settings.us_mid_cap_cutoff_bn ?? 8.0));
      setUsLabel(body.settings.us_cutoffs_label ?? 'S&P 1500 Cutoffs');
      setNotice(`Saved cutoffs (${body.settings.cutoffs_label} · ${body.settings.us_cutoffs_label ?? 'S&P 1500 Cutoffs'}).`);
    } catch {
      setError('Network error while saving cutoffs.');
    } finally {
      setSavingCutoffs(false);
    }
  }

  async function handleRefreshMetadata() {
    if (syncingMeta) return;
    setSyncingMeta(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/metadata/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: forceRefreshMeta }),
      });
      if (onUnauthorized?.(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        marketCapsUpdated?: number;
        profilesUpdated?: number;
        failedSymbols?: string[];
        coverage?: AdminMetadataSummary;
      };
      if (!res.ok) {
        setError(body.error ?? 'Metadata refresh failed.');
        return;
      }
      setNotice(
        `Refreshed metadata: ${body.marketCapsUpdated ?? 0} market caps, ${body.profilesUpdated ?? 0} profiles (${body.failedSymbols?.length ?? 0} failed).`
      );
      const freshRes = await fetch('/api/admin/settings/market-cap', {
        cache: 'no-store',
      });
      if (onUnauthorized?.(freshRes)) return;
      if (freshRes.ok) {
        const fresh = (await freshRes.json()) as AdminMetadataSummary;
        setSummary(fresh);
        onSummaryChange?.(fresh);
      }
    } catch {
      setError('Network error while refreshing metadata.');
    } finally {
      setSyncingMeta(false);
    }
  }

  async function handleAmfiUpload(e: FormEvent) {
    e.preventDefault();
    if (!amfiFile || uploadingAmfi) return;
    setUploadingAmfi(true);
    setNotice(null);
    setError(null);
    try {
      const fd = new FormData();
      fd.set('file', amfiFile);
      if (amfiPeriod.trim()) fd.set('amfi_period', amfiPeriod.trim());
      fd.set('apply_cutoffs', applySuggestedCutoffs ? 'true' : 'false');

      const res = await fetch('/api/admin/metadata/amfi-upload', {
        method: 'POST',
        body: fd,
      });
      if (onUnauthorized?.(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        uploadedRows?: number;
        matchedSymbolsUpdated?: number;
        trackedPortfolioMatches?: number;
        amfi_period?: string;
        suggested_large_cap_cutoff_cr?: number | null;
        suggested_mid_cap_cutoff_cr?: number | null;
        summary?: AdminMetadataSummary;
      };
      if (!res.ok) {
        setError(body.error ?? 'AMFI upload failed.');
        return;
      }
      if (body.summary) {
        setSummary(body.summary);
        onSummaryChange?.(body.summary);
        setLargeCutoff(String(body.summary.settings.large_cap_cutoff_cr));
        setMidCutoff(String(body.summary.settings.mid_cap_cutoff_cr));
        setLabel(body.summary.settings.cutoffs_label);
      }
      const cutoffNote =
        body.suggested_large_cap_cutoff_cr && body.suggested_mid_cap_cutoff_cr
          ? ` Suggested cutoffs: ≥₹${body.suggested_large_cap_cutoff_cr.toLocaleString('en-IN')} Cr / ≥₹${body.suggested_mid_cap_cutoff_cr.toLocaleString('en-IN')} Cr.`
          : '';
      const trackedNote =
        typeof body.trackedPortfolioMatches === 'number'
          ? ` (${body.trackedPortfolioMatches} matching current holdings)`
          : '';
      setNotice(
        `Saved ${body.uploadedRows ?? 0} AMFI rows${trackedNote} for ${body.amfi_period ?? 'Official List'}.${cutoffNote}`
      );
      setAmfiFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch {
      setError('Network error while uploading AMFI file.');
    } finally {
      setUploadingAmfi(false);
    }
  }

  const classifiedCount = summary
    ? summary.total_symbols - summary.unclassified_cap_count
    : 0;

  const containerClass =
    variant === 'nested'
      ? 'mt-5 rounded-lg border border-zinc-200/80 bg-zinc-50/50 p-3.5 sm:p-4 dark:border-zinc-800 dark:bg-zinc-950/50'
      : 'rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none';

  return (
    <section className={containerClass}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {variant === 'nested' ? (
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              Market-Cap &amp; AMFI Classification
            </p>
          ) : (
            <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              Market-Cap &amp; AMFI Classification
            </h2>
          )}
          {summary ? (
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {classifiedCount}/{summary.total_symbols} cap-classified ·{' '}
              {summary.with_sector_count} with sector ·{' '}
              {summary.amfi_backed_count} AMFI-backed
              {summary.unclassified_cap_count > 0
                ? ` · ${summary.unclassified_cap_count} unclassified`
                : ''}
            </p>
          ) : (
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              Configure AMFI cutoffs, upload official list, or refresh Yahoo metadata.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={forceRefreshMeta}
              disabled={syncingMeta}
              onChange={(e) => setForceRefreshMeta(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-zinc-950 dark:accent-zinc-100"
            />
            <span>Force refresh</span>
          </label>
          <button
            type="button"
            disabled={syncingMeta}
            onClick={handleRefreshMetadata}
            className="min-h-[40px] shrink-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-7 sm:min-h-0 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:shadow-none dark:hover:border-zinc-700"
          >
            {syncingMeta ? 'Refreshing...' : 'Refresh metadata'}
          </button>
        </div>
      </div>

      {notice ? (
        <p className="mt-2.5 text-xs text-emerald-700 dark:text-emerald-400">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mt-2.5 text-xs text-rose-700 dark:text-rose-400">
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleSaveCutoffs}
        className="mt-3 space-y-3"
      >
        <div>
          <p className="mb-1.5 text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
            India (NSE · INR Crores)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
            <label className="space-y-1 sm:col-span-3">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                Large Cap ≥ ₹ Cr
              </span>
              <input
                type="number"
                min={1}
                value={largeCutoff}
                onChange={(e) => setLargeCutoff(e.target.value)}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-base tabular-nums text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>

            <label className="space-y-1 sm:col-span-3">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                Mid Cap ≥ ₹ Cr
              </span>
              <input
                type="number"
                min={1}
                value={midCutoff}
                onChange={(e) => setMidCutoff(e.target.value)}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-base tabular-nums text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>

            <label className="space-y-1 sm:col-span-6">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                India Cutoffs Label
              </span>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="AMFI Jul 2026"
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[10.5px] font-medium uppercase tracking-[0.05em] text-zinc-400 dark:text-zinc-500">
            US (NYSE / NASDAQ · USD Billions)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
            <label className="space-y-1 sm:col-span-3">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                Large Cap ≥ $B
              </span>
              <input
                type="number"
                step="0.1"
                min={0.1}
                value={usLargeCutoff}
                onChange={(e) => setUsLargeCutoff(e.target.value)}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-base tabular-nums text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>

            <label className="space-y-1 sm:col-span-3">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                Mid Cap ≥ $B
              </span>
              <input
                type="number"
                step="0.1"
                min={0.1}
                value={usMidCutoff}
                onChange={(e) => setUsMidCutoff(e.target.value)}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-base tabular-nums text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>

            <label className="space-y-1 sm:col-span-4">
              <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                US Cutoffs Label
              </span>
              <input
                type="text"
                value={usLabel}
                onChange={(e) => setUsLabel(e.target.value)}
                placeholder="S&P 1500 Cutoffs"
                className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
              />
            </label>

            <button
              type="submit"
              disabled={savingCutoffs}
              className="min-h-[40px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:col-span-2 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {savingCutoffs ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </form>

      <form
        onSubmit={handleAmfiUpload}
        className="mt-3 space-y-2 border-t border-zinc-200/70 pt-3 dark:border-zinc-800/70"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
          <label className="space-y-1 sm:col-span-5">
            <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
              India (AMFI) List (.xlsx / .csv)
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => setAmfiFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-zinc-600 file:mr-2.5 file:rounded-md file:border file:border-zinc-200 file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-zinc-800 dark:text-zinc-400 dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-200"
            />
          </label>
          <label className="space-y-1 sm:col-span-4">
            <span className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
              AMFI Period
            </span>
            <input
              type="text"
              value={amfiPeriod}
              onChange={(e) => setAmfiPeriod(e.target.value)}
              placeholder="Jul-Dec 2026"
              className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
            />
          </label>
          <button
            type="submit"
            disabled={!amfiFile || uploadingAmfi}
            className="min-h-[40px] rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 hover:bg-zinc-50 disabled:opacity-45 sm:col-span-3 sm:h-8 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          >
            {uploadingAmfi ? 'Uploading...' : 'Upload AMFI list'}
          </button>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          <input
            type="checkbox"
            checked={applySuggestedCutoffs}
            onChange={(e) => setApplySuggestedCutoffs(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-zinc-950 dark:accent-zinc-100"
          />
          <span>Apply suggested market-cap cutoffs from uploaded file</span>
        </label>
      </form>
    </section>
  );
}
