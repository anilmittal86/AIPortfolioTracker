'use client';

import { useMemo, useState } from 'react';
import { formatModelLabel, formatTimestampCompact } from '@/lib/format';
import { isActiveJobStatus, type GenerationJobItem } from '@/lib/jobs/types';

interface AdminJobsPanelProps {
  jobs: GenerationJobItem[];
  jobsError: string | null;
  refreshingJobs: boolean;
  jobActionId: string | null;
  clearingFinishedJobs: boolean;
  nowTickMs: number;
  onRefresh: () => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onClearFinished: () => void;
  onOpenPreview: (job: GenerationJobItem) => void;
}

export function AdminJobsPanel({
  jobs,
  jobsError,
  refreshingJobs,
  jobActionId,
  clearingFinishedJobs,
  nowTickMs,
  onRefresh,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onClearFinished,
  onOpenPreview,
}: AdminJobsPanelProps) {
  const [showAllJobs, setShowAllJobs] = useState(false);
  const [confirmClearFinished, setConfirmClearFinished] = useState(false);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => isActiveJobStatus(j.status)),
    [jobs]
  );

  const { visibleJobs, finishedJobsCount, hiddenFinishedJobsCount } =
    useMemo(() => {
      const active = jobs.filter((j) => isActiveJobStatus(j.status));
      const finished = jobs.filter((j) => !isActiveJobStatus(j.status));
      const recentFinished = showAllJobs ? finished : finished.slice(0, 3);
      return {
        visibleJobs: [...active, ...recentFinished],
        finishedJobsCount: finished.length,
        hiddenFinishedJobsCount: showAllJobs
          ? 0
          : Math.max(0, finished.length - 3),
      };
    }, [jobs, showAllJobs]);

  if (jobs.length === 0 && !jobsError) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3 text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-5 dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none">
        <span>No recent generation jobs</span>
        <button
          type="button"
          disabled={refreshingJobs}
          onClick={onRefresh}
          className="inline-flex min-h-[36px] shrink-0 items-center text-xs text-zinc-500 underline underline-offset-4 transition-colors hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          {refreshingJobs ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>
    );
  }

  return (
    <section className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
            Active &amp; Recent Jobs
          </h2>
          {hasActiveJobs ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-700 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700/80">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              Live
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {finishedJobsCount > 0 ? (
            confirmClearFinished ? (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={clearingFinishedJobs}
                  onClick={() => {
                    setConfirmClearFinished(false);
                    setShowAllJobs(false);
                    onClearFinished();
                  }}
                  className="inline-flex min-h-[36px] items-center font-medium text-rose-700 hover:underline disabled:opacity-50 sm:min-h-0 dark:text-rose-400"
                >
                  {clearingFinishedJobs ? 'Clearing...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  disabled={clearingFinishedJobs}
                  onClick={() => setConfirmClearFinished(false)}
                  className="inline-flex min-h-[36px] items-center text-zinc-500 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={clearingFinishedJobs || jobActionId !== null}
                onClick={() => setConfirmClearFinished(true)}
                className="inline-flex min-h-[36px] shrink-0 items-center text-xs text-zinc-500 hover:text-rose-700 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-rose-400"
              >
                Clear finished
              </button>
            )
          ) : null}

          <button
            type="button"
            disabled={refreshingJobs}
            onClick={onRefresh}
            className="inline-flex min-h-[36px] shrink-0 items-center text-xs text-zinc-500 underline underline-offset-4 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            {refreshingJobs ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {jobsError ? (
        <p className="mt-3 text-xs text-rose-700 dark:text-rose-400">
          {jobsError}
        </p>
      ) : null}

      <div className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800/70 dark:border-zinc-800">
        {visibleJobs.map((job) => {
          const active = isActiveJobStatus(job.status);
          const liveElapsedMs = active
            ? Math.max(
                job.elapsed_ms ?? 0,
                nowTickMs - new Date(job.started_at ?? job.created_at).getTime()
              )
            : (job.elapsed_ms ?? 0);
          const elapsedSecs = Math.max(0, Math.round(liveElapsedMs / 1000));
          const statusBadgeClass =
            job.status === 'completed'
              ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-500/20'
              : job.status === 'failed'
                ? 'bg-rose-50 text-rose-700 ring-rose-600/15 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/20'
                : job.status === 'cancelled'
                  ? 'bg-zinc-100 text-zinc-500 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80'
                  : 'bg-amber-50 text-amber-800 ring-amber-600/15 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/20';

          return (
            <div key={job.id} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium text-zinc-950 dark:text-zinc-50">
                    {formatModelLabel(job.model_id)}
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-medium ring-1 ring-inset ${statusBadgeClass}`}
                  >
                    {job.status}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                    {job.api_model}
                  </span>
                </div>

                <span className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                  {formatTimestampCompact(job.created_at)}
                </span>
              </div>

              <p
                className="truncate text-xs text-zinc-600 dark:text-zinc-400"
                title={job.prompt_text}
              >
                {job.prompt_text}
              </p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                <span>{job.progress_stage ?? job.status}</span>
                <span>· {elapsedSecs}s</span>
                <span>· {job.thought_chunks_count} thoughts</span>
                <span>· {job.output_chars.toLocaleString()} chars</span>
                <span>· {job.search_queries_count} searches</span>
                {job.web_search_enabled &&
                job.actual_web_search_used === false ? (
                  <span className="text-amber-700 dark:text-amber-400">
                    · no web search used
                  </span>
                ) : null}
              </div>

              {job.search_queries.length > 0 ? (
                <details className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  <summary className="cursor-pointer select-none hover:text-zinc-900 dark:hover:text-zinc-200">
                    View {job.search_queries.length} search quer
                    {job.search_queries.length === 1 ? 'y' : 'ies'}
                  </summary>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    {job.search_queries.map((q, idx) => (
                      <li key={`${idx}-${q}`} className="break-words">
                        {q}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}

              {job.error_message ? (
                <p className="break-words text-xs leading-relaxed text-rose-700 dark:text-rose-400">
                  {job.error_code ? `${job.error_code}: ` : ''}
                  {job.error_message}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {job.status === 'completed' && job.preview_json ? (
                  <button
                    type="button"
                    onClick={() => onOpenPreview(job)}
                    className="inline-flex min-h-[40px] items-center rounded-lg bg-zinc-950 px-3 text-xs font-medium text-white transition-opacity hover:opacity-90 sm:h-7 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                  >
                    Open Preview
                  </button>
                ) : null}

                {active ? (
                  <button
                    type="button"
                    disabled={jobActionId === job.id || job.cancel_requested}
                    onClick={() => onCancelJob(job.id)}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-50 sm:h-7 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-zinc-50"
                  >
                    {job.cancel_requested ? 'Cancelling...' : 'Cancel'}
                  </button>
                ) : null}

                {job.status === 'failed' || job.status === 'cancelled' ? (
                  <button
                    type="button"
                    disabled={jobActionId === job.id}
                    onClick={() => onRetryJob(job.id)}
                    title={
                      job.has_raw_llm_output
                        ? 'Skips LLM call and resumes from saved raw output'
                        : 'Retries generation from scratch'
                    }
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-7 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
                  >
                    {jobActionId === job.id
                      ? 'Retrying...'
                      : job.has_raw_llm_output
                        ? 'Retry Stage'
                        : 'Retry'}
                  </button>
                ) : null}

                {!active ? (
                  <button
                    type="button"
                    disabled={jobActionId !== null || clearingFinishedJobs}
                    onClick={() => onDeleteJob(job.id)}
                    className="inline-flex min-h-[40px] items-center rounded-lg px-2 text-xs text-zinc-500 transition-colors hover:text-rose-700 disabled:opacity-50 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-rose-400"
                  >
                    {jobActionId === job.id ? 'Removing...' : 'Delete'}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {hiddenFinishedJobsCount > 0 ||
      (showAllJobs && finishedJobsCount > 3) ? (
        <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setShowAllJobs((v) => !v)}
            className="text-xs text-zinc-500 underline underline-offset-4 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            {showAllJobs
              ? 'Show fewer'
              : `Show ${hiddenFinishedJobsCount} older`}
          </button>
        </div>
      ) : null}
    </section>
  );
}
