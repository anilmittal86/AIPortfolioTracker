'use client';

import { useState, type FormEvent } from 'react';
import { Upload, X } from 'lucide-react';
import { TARGET_UNIVERSES } from '@/lib/benchmarks';

interface SyncUniverseModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function SyncUniverseModal({
  open,
  onClose,
  onSuccess,
}: SyncUniverseModalProps) {
  const [targetIndex, setTargetIndex] = useState<string>('NIFTY 500');
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) {
      setError('Select an NSE constituent CSV file first.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setResultMsg(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('target_index', targetIndex);

      const res = await fetch('/api/sync/universe', {
        method: 'POST',
        body: formData,
      });
      const body = (await res.json()) as {
        error?: string;
        upsertedSymbols?: number;
        targetIndex?: string;
      };
      if (!res.ok) {
        setError(body.error ?? 'Failed to import NSE CSV.');
      } else {
        setResultMsg(
          `Upserted ${body.upsertedSymbols ?? 0} symbols into ${body.targetIndex ?? targetIndex}.`
        );
        onSuccess?.();
      }
    } catch {
      setError('Network error while uploading NSE constituent CSV.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-universe-title"
    >
      <div className="w-full max-w-md rounded-md border border-[#E5E7EB] bg-white p-5">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
          <h2
            id="sync-universe-title"
            className="text-sm font-semibold text-[#111827]"
          >
            Sync NSE Constituent CSV
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <p className="text-xs leading-relaxed text-[#6B7280]">
            Upload official NSE index constituent CSVs (such as{' '}
            <code className="font-mono text-[#111827]">ind_nifty500list.csv</code>,{' '}
            <code className="font-mono text-[#111827]">ind_niftysmallcap250list.csv</code>, or{' '}
            <code className="font-mono text-[#111827]">ind_niftymidcap150list.csv</code>) to update{' '}
            <code className="font-mono text-[#111827]">nse_symbols</code> and tag index membership.
          </p>

          <div>
            <label
              htmlFor="csv-target-index"
              className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
            >
              Target Index Tag
            </label>
            <select
              id="csv-target-index"
              value={targetIndex}
              onChange={(e) => setTargetIndex(e.target.value)}
              className="mt-1.5 h-8 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] focus:border-[#111827] focus:outline-none"
            >
              {TARGET_UNIVERSES.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="csv-file-input"
              className="block text-[11px] font-medium uppercase tracking-wider text-[#6B7280]"
            >
              NSE Constituent CSV File
            </label>
            <input
              id="csv-file-input"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="mt-1.5 block w-full rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 py-1.5 text-xs text-[#111827] file:mr-3 file:rounded file:border file:border-[#E5E7EB] file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#111827]"
            />
          </div>

          {error ? (
            <p className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs text-[#B91C1C]">
              {error}
            </p>
          ) : null}

          {resultMsg ? (
            <p className="rounded border border-[#BBF7D0] bg-[#F0FDF4] px-2.5 py-1.5 text-xs text-[#15803D]">
              {resultMsg}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-[#F8F9FA]"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#111827] px-3 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {submitting ? 'Importing...' : 'Import CSV'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
