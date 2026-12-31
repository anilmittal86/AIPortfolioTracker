'use client';

import { useMemo, useState } from 'react';
import type { PromptSubmissionStatus } from '@/db/schema';
import { formatTimestampCompact } from '@/lib/format';
import type { AdminPromptSubmissionItem } from '@/lib/submissions/service';

interface AdminSubmissionsPanelProps {
  submissions: AdminPromptSubmissionItem[];
  pendingCount: number;
  loading: boolean;
  updatingId: string | null;
  deletingId: string | null;
  error: string | null;
  onRefresh: () => void;
  onUseInGenerator: (sub: AdminPromptSubmissionItem) => void;
  onUpdateStatus: (id: string, status: PromptSubmissionStatus) => void;
  onDelete: (id: string) => Promise<boolean>;
}

export function AdminSubmissionsPanel({
  submissions,
  pendingCount,
  loading,
  updatingId,
  deletingId,
  error,
  onRefresh,
  onUseInGenerator,
  onUpdateStatus,
  onDelete,
}: AdminSubmissionsPanelProps) {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const visibleSubmissions = useMemo(
    () =>
      filter === 'pending'
        ? submissions.filter((s) => s.status === 'pending')
        : submissions,
    [submissions, filter]
  );

  return (
    <section className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
            Prompt Submissions
          </h2>
          <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-700 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700/80">
            Pending ({pendingCount})
          </span>
        </div>

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div
            role="group"
            aria-label="Filter prompt submissions"
            className="inline-flex flex-1 items-center rounded-lg bg-zinc-100 p-0.5 sm:flex-initial dark:bg-zinc-800/80"
          >
            <button
              type="button"
              aria-pressed={filter === 'pending'}
              onClick={() => setFilter('pending')}
              className={`min-h-[38px] flex-1 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 sm:flex-initial ${
                filter === 'pending'
                  ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Pending ({pendingCount})
            </button>
            <button
              type="button"
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`min-h-[38px] flex-1 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 sm:flex-initial ${
                filter === 'all'
                  ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              All
            </button>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex min-h-[38px] shrink-0 items-center rounded-lg px-2 text-xs text-zinc-500 underline underline-offset-4 transition-colors hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error ? (
        <p className="mt-3 text-xs text-rose-700 dark:text-rose-400">{error}</p>
      ) : null}

      <div className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800/70 dark:border-zinc-800">
        {loading ? (
          <p className="py-6 text-xs text-zinc-400 dark:text-zinc-500">
            Loading submissions...
          </p>
        ) : visibleSubmissions.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
            {filter === 'pending'
              ? 'No pending prompt submissions.'
              : 'No prompt submissions yet.'}
          </p>
        ) : (
          visibleSubmissions.map((sub) => (
            <div key={sub.id} className="space-y-2.5 py-4">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-900 dark:text-zinc-100">
                {sub.prompt_text}
              </p>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] font-medium capitalize text-zinc-700 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700/80">
                  {sub.status}
                </span>
                <span className="font-mono tabular-nums">
                  {formatTimestampCompact(sub.created_at)}
                </span>
                {sub.submitter_name ? <span>· {sub.submitter_name}</span> : null}
                {sub.submitter_contact ? (
                  <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                    · {sub.submitter_contact}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => onUseInGenerator(sub)}
                  className="inline-flex min-h-[40px] items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 sm:h-7 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:shadow-none dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
                >
                  Use in Generator
                </button>

                {sub.status !== 'used' ? (
                  <button
                    type="button"
                    disabled={updatingId !== null}
                    onClick={() => onUpdateStatus(sub.id, 'used')}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 text-xs text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-40 sm:h-7 sm:min-h-0 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-50"
                  >
                    {updatingId === sub.id ? 'Updating...' : 'Mark Used'}
                  </button>
                ) : null}

                {sub.status === 'pending' ? (
                  <button
                    type="button"
                    disabled={updatingId !== null}
                    onClick={() => onUpdateStatus(sub.id, 'dismissed')}
                    className="inline-flex min-h-[40px] items-center rounded-lg px-2.5 text-xs text-zinc-500 transition-colors hover:text-zinc-950 disabled:opacity-40 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Dismiss
                  </button>
                ) : null}

                {confirmDeleteId === sub.id ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingId === sub.id}
                      onClick={async () => {
                        const ok = await onDelete(sub.id);
                        if (ok) setConfirmDeleteId(null);
                      }}
                      className="inline-flex min-h-[40px] items-center rounded-md px-2 text-xs font-medium text-rose-700 hover:underline disabled:opacity-50 sm:h-7 sm:min-h-0 dark:text-rose-400"
                    >
                      {deletingId === sub.id ? 'Deleting...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === sub.id}
                      onClick={() => setConfirmDeleteId(null)}
                      className="inline-flex min-h-[40px] items-center rounded-md px-2 text-xs text-zinc-500 hover:text-zinc-950 disabled:opacity-40 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={deletingId !== null}
                    onClick={() => setConfirmDeleteId(sub.id)}
                    className="inline-flex min-h-[40px] items-center rounded-lg px-2.5 text-xs text-zinc-500 transition-colors hover:text-rose-700 disabled:opacity-40 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-rose-400"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
