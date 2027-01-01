'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { CommunityApprovalItem } from '@/lib/admin/community-approvals';
import {
  formatDisplayDate,
  formatReturnText,
  formatTimestampCompact,
  returnColorClass,
} from '@/lib/format';
import { getMarketConfig } from '@/lib/markets/registry';

interface AdminApprovalsPanelProps {
  approvals: CommunityApprovalItem[];
  pendingCount: number;
  loading: boolean;
  error: string | null;
  onRefresh: (statusFilter: 'pending_review' | 'all') => Promise<void>;
  onModerate: (
    id: string,
    payload: {
      action: 'approve' | 'reject' | 'revoke';
      rejection_reason?: string;
      display_title?: string;
      universe_label?: string | null;
    }
  ) => Promise<boolean>;
}

export function AdminApprovalsPanel({
  approvals,
  pendingCount,
  loading,
  error,
  onRefresh,
  onModerate,
}: AdminApprovalsPanelProps) {
  const [filter, setFilter] = useState<'pending_review' | 'all'>(
    'pending_review'
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [titleDrafts, setTitleDrafts] = useState<Record<string, string>>({});
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  async function handleFilterChange(next: 'pending_review' | 'all') {
    setFilter(next);
    await onRefresh(next);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            Community Approvals
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Review user-submitted prompt groups before publishing to the public
            leaderboard.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Filter community submissions"
            className="inline-flex h-8 items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800"
          >
            <button
              type="button"
              aria-pressed={filter === 'pending_review'}
              onClick={() => void handleFilterChange('pending_review')}
              className={`h-full rounded-md px-2.5 text-xs transition-all ${
                filter === 'pending_review'
                  ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
            >
              Pending ({pendingCount})
            </button>
            <button
              type="button"
              aria-pressed={filter === 'all'}
              onClick={() => void handleFilterChange('all')}
              className={`h-full rounded-md px-2.5 text-xs transition-all ${
                filter === 'all'
                  ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
            >
              All
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh(filter)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">{error}</p>
      ) : null}

      {approvals.length === 0 ? (
        <div className="rounded-xl border border-zinc-200/80 bg-white px-5 py-10 text-center text-xs text-zinc-500 dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400">
          {filter === 'pending_review'
            ? 'No community prompt groups awaiting review.'
            : 'No user-owned prompt groups yet.'}
        </div>
      ) : (
        <div className="space-y-3">
          {approvals.map((item) => {
            const marketCfg = getMarketConfig(item.market);
            const draftTitle = titleDrafts[item.id] ?? item.display_title;
            const isRejecting = rejectingId === item.id;
            const isBusy = busyId === item.id;

            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                <div className="space-y-3 border-b border-zinc-100 p-4 sm:px-5 dark:border-zinc-800/80">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                          {marketCfg.label}
                        </span>
                        {item.universe_label ? (
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                            {item.universe_label}
                          </span>
                        ) : null}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                            item.publish_status === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-500/25'
                              : item.publish_status === 'pending_review'
                                ? 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25'
                                : item.publish_status === 'rejected'
                                  ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/25'
                                  : 'bg-zinc-100 text-zinc-600 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700'
                          }`}
                        >
                          {item.publish_status.replace('_', ' ')}
                        </span>
                        {item.author_display_name ? (
                          <span className="text-xs text-zinc-500 dark:text-zinc-400">
                            by {item.author_display_name}
                          </span>
                        ) : null}
                        {item.publish_requested_at ? (
                          <span className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                            {formatTimestampCompact(item.publish_requested_at)}
                          </span>
                        ) : null}
                      </div>

                      <input
                        type="text"
                        aria-label={`Public display title for ${item.display_title}`}
                        value={draftTitle}
                        onChange={(e) =>
                          setTitleDrafts((prev) => ({
                            ...prev,
                            [item.id]: e.target.value,
                          }))
                        }
                        className="h-9 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-sm font-semibold text-zinc-950 focus:border-zinc-900 focus:outline-none sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:focus:border-zinc-400"
                      />
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {item.publish_status !== 'approved' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyId(item.id);
                            await onModerate(item.id, {
                              action: 'approve',
                              display_title:
                                draftTitle.trim() || item.display_title,
                            });
                            setRejectingId(null);
                            setBusyId(null);
                          }}
                          className="min-h-[38px] rounded-lg bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                        >
                          Approve &amp; Publish
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyId(item.id);
                            await onModerate(item.id, { action: 'revoke' });
                            setBusyId(null);
                          }}
                          className="min-h-[38px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:border-zinc-300 disabled:opacity-50 sm:h-8 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                        >
                          Revoke from Leaderboard
                        </button>
                      )}

                      {item.publish_status !== 'rejected' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingId(isRejecting ? null : item.id);
                            setRejectReason(
                              item.publish_rejection_reason ?? ''
                            );
                          }}
                          className="min-h-[38px] rounded-lg border border-rose-200 bg-white px-3 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 sm:h-8 sm:min-h-0 dark:border-rose-900/60 dark:bg-zinc-950 dark:text-rose-400"
                        >
                          Reject
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <p className="rounded-lg border border-zinc-100 bg-zinc-50/70 px-3 py-2 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                    {item.canonical_prompt}
                  </p>

                  {isRejecting ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        maxLength={240}
                        placeholder="Optional rejection reason shown to the author..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        className="h-10 flex-1 rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(item.id);
                          const ok = await onModerate(item.id, {
                            action: 'reject',
                            rejection_reason: rejectReason.trim() || undefined,
                          });
                          if (ok) {
                            setRejectingId(null);
                            setRejectReason('');
                          }
                          setBusyId(null);
                        }}
                        className="min-h-[38px] rounded-md bg-rose-700 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0"
                      >
                        Confirm Reject
                      </button>
                    </div>
                  ) : null}
                </div>

                {item.portfolios.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-zinc-100 text-[10.5px] uppercase tracking-[0.06em] text-zinc-400 dark:border-zinc-800/80 dark:text-zinc-500">
                          <th className="px-4 py-2 font-medium sm:px-5">
                            Model
                          </th>
                          <th className="px-3 py-2 font-medium">Inception</th>
                          <th className="px-3 py-2 text-right font-medium">
                            Stocks
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            ITD
                          </th>
                          <th className="px-4 py-2 text-right font-medium sm:px-5">
                            Inspect
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {item.portfolios.map((p) => (
                          <tr key={p.id}>
                            <td className="px-4 py-2.5 font-medium text-zinc-900 sm:px-5 dark:text-zinc-100">
                              {p.display_model_name}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {formatDisplayDate(p.t0_price_date)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-zinc-600 dark:text-zinc-300">
                              {p.stock_count}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums">
                              <span className={returnColorClass(p.return_itd)}>
                                {formatReturnText(p.return_itd)}
                              </span>
                              {p.alpha_itd !== null ? (
                                <span className="ml-1.5 text-[10px] text-zinc-400">
                                  ({formatReturnText(p.alpha_itd)})
                                </span>
                              ) : null}
                            </td>
                            <td className="px-4 py-2.5 text-right sm:px-5">
                              <Link
                                href={`/portfolio/${p.slug}`}
                                className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-300 dark:hover:text-zinc-50"
                              >
                                <span>Dossier</span>
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
