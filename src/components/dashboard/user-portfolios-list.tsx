'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  formatDisplayDate,
  formatReturnText,
  returnColorClass,
} from '@/lib/format';
import { getModelProviderMeta } from '@/lib/llm/display';
import {
  getMarketConfig,
  type MarketCode,
} from '@/lib/markets/registry';
import type { UserPromptGroupItem } from '@/lib/portfolios/user-service';

interface UserPortfoliosListProps {
  promptGroups: UserPromptGroupItem[];
  defaultAuthorName: string;
  onChanged: () => Promise<void>;
}

export function UserPortfoliosList({
  promptGroups,
  defaultAuthorName,
  onChanged,
}: UserPortfoliosListProps) {
  const [marketFilter, setMarketFilter] = useState<'ALL' | MarketCode>('ALL');
  const [renamingSlug, setRenamingSlug] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingSlug, setSavingSlug] = useState<string | null>(null);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(
    null
  );
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);

  const [submitGroupId, setSubmitGroupId] = useState<string | null>(null);
  const [authorInput, setAuthorInput] = useState(defaultAuthorName);
  const [submittingGroupId, setSubmittingGroupId] = useState<string | null>(
    null
  );
  const [withdrawingGroupId, setWithdrawingGroupId] = useState<string | null>(
    null
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const filteredGroups = useMemo(() => {
    return promptGroups.filter(
      (g) => marketFilter === 'ALL' || g.market === marketFilter
    );
  }, [promptGroups, marketFilter]);

  async function handleRename(slug: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setSavingSlug(slug);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/my/portfolios/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setActionError(body.error ?? 'Failed to rename portfolio.');
        return;
      }
      setRenamingSlug(null);
      setRenameValue('');
      setActionNotice('Portfolio renamed.');
      await onChanged();
    } catch {
      setActionError('Network error while renaming portfolio.');
    } finally {
      setSavingSlug(null);
    }
  }

  async function handleDelete(slug: string) {
    setDeletingSlug(slug);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/my/portfolios/${encodeURIComponent(slug)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setActionError(body.error ?? 'Failed to delete portfolio.');
        return;
      }
      setConfirmDeleteSlug(null);
      setActionNotice('Portfolio deleted.');
      await onChanged();
    } catch {
      setActionError('Network error while deleting portfolio.');
    } finally {
      setDeletingSlug(null);
    }
  }

  async function handleSubmitPublic(groupId: string) {
    setSubmittingGroupId(groupId);
    setActionError(null);
    setActionNotice(null);
    try {
      const payload = authorInput.trim()
        ? { author_display_name: authorInput.trim() }
        : {};
      const res = await fetch(
        `/api/my/prompt-groups/${encodeURIComponent(groupId)}/submit-public`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(body.error ?? 'Failed to submit for leaderboard.');
        return;
      }
      setSubmitGroupId(null);
      setActionNotice('Submitted for public leaderboard review.');
      await onChanged();
    } catch {
      setActionError('Network error while submitting.');
    } finally {
      setSubmittingGroupId(null);
    }
  }

  async function handleWithdraw(groupId: string) {
    setWithdrawingGroupId(groupId);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/my/prompt-groups/${encodeURIComponent(groupId)}/submit-public`,
        { method: 'DELETE' }
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(body.error ?? 'Failed to withdraw submission.');
        return;
      }
      setActionNotice('Submission withdrawn.');
      await onChanged();
    } catch {
      setActionError('Network error while withdrawing.');
    } finally {
      setWithdrawingGroupId(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            My Locked Portfolios
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Tracked daily at market close. Submit completed prompt groups for
            public leaderboard review.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter portfolios by market"
          className="inline-flex h-9 shrink-0 items-center self-start rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5 sm:self-auto dark:border-zinc-800 dark:bg-zinc-900"
        >
          {(
            [
              { id: 'ALL', label: 'All' },
              { id: 'IN', label: 'India' },
              { id: 'US', label: 'US' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={marketFilter === opt.id}
              onClick={() => setMarketFilter(opt.id)}
              className={`h-full rounded-md px-3 text-xs font-medium transition-colors ${
                marketFilter === opt.id
                  ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {actionError ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">
          {actionError}
        </p>
      ) : null}
      {actionNotice ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          {actionNotice}
        </p>
      ) : null}

      {filteredGroups.length === 0 ? (
        <div className="rounded-xl border border-zinc-200/80 bg-white px-5 py-10 text-center text-xs text-zinc-500 dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400">
          {promptGroups.length === 0
            ? 'No locked portfolios yet. Run a prompt above and lock the preview to start live tracking.'
            : 'No portfolios match the selected market.'}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredGroups.map((group) => {
            const marketCfg = getMarketConfig(group.market);
            const isSubmittingHere = submitGroupId === group.id;

            return (
              <div
                key={group.id}
                className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                <div className="flex flex-col gap-3 border-b border-zinc-100 bg-zinc-50/60 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-5 dark:border-zinc-800/80 dark:bg-zinc-900/80">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {group.display_title}
                      </h3>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                        {marketCfg.label}
                      </span>
                      {group.publish_status === 'approved' ? (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-500/25">
                          Live on Leaderboard
                        </span>
                      ) : group.publish_status === 'pending_review' ? (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25">
                          Pending Approval
                        </span>
                      ) : group.publish_status === 'rejected' ? (
                        <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/25">
                          Not Listed
                        </span>
                      ) : (
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700">
                          Private
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">
                      {group.canonical_prompt}
                    </p>
                    {group.publish_status === 'rejected' &&
                    group.publish_rejection_reason ? (
                      <p className="text-[11px] text-rose-700 dark:text-rose-400">
                        Note: {group.publish_rejection_reason}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {group.publish_status === 'private' ||
                    group.publish_status === 'rejected' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setAuthorInput(
                            group.author_display_name || defaultAuthorName
                          );
                          setSubmitGroupId(
                            isSubmittingHere ? null : group.id
                          );
                        }}
                        className="inline-flex min-h-[38px] items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:min-h-0 sm:py-1.5 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-zinc-600"
                      >
                        {group.publish_status === 'rejected'
                          ? 'Resubmit'
                          : 'Submit to Leaderboard'}
                      </button>
                    ) : group.publish_status === 'pending_review' ? (
                      <button
                        type="button"
                        disabled={withdrawingGroupId === group.id}
                        onClick={() => void handleWithdraw(group.id)}
                        className="inline-flex min-h-[38px] items-center px-2 text-xs text-zinc-500 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        {withdrawingGroupId === group.id
                          ? 'Withdrawing...'
                          : 'Withdraw'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {isSubmittingHere ? (
                  <div className="flex flex-col gap-2.5 border-b border-zinc-100 bg-zinc-50 px-4 py-3 sm:flex-row sm:items-end sm:px-5 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`author-name-${group.id}`}
                        className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        Public Display Name (optional)
                      </label>
                      <input
                        id={`author-name-${group.id}`}
                        type="text"
                        maxLength={60}
                        value={authorInput}
                        onChange={(e) => setAuthorInput(e.target.value)}
                        placeholder={defaultAuthorName}
                        className="mt-1 h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-400"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submittingGroupId === group.id}
                        onClick={() => void handleSubmitPublic(group.id)}
                        className="min-h-[40px] rounded-lg bg-zinc-950 px-3.5 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                      >
                        {submittingGroupId === group.id
                          ? 'Submitting...'
                          : 'Confirm Submit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubmitGroupId(null)}
                        className="min-h-[40px] px-2 text-xs text-zinc-500 hover:text-zinc-950 sm:h-8 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {group.portfolios.map((p) => {
                    const providerMeta = getModelProviderMeta(
                      p.model_id,
                      p.model_provider
                    );
                    const isRenaming = renamingSlug === p.slug;
                    const isConfirmingDelete = confirmDeleteSlug === p.slug;

                    return (
                      <div key={p.id} className="px-4 py-3 sm:px-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={renameValue}
                                  autoFocus
                                  onChange={(e) =>
                                    setRenameValue(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleRename(p.slug);
                                    }
                                    if (e.key === 'Escape') {
                                      setRenamingSlug(null);
                                    }
                                  }}
                                  className="h-10 min-w-[200px] flex-1 rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
                                />
                                <button
                                  type="button"
                                  disabled={savingSlug === p.slug}
                                  onClick={() => void handleRename(p.slug)}
                                  className="min-h-[38px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingSlug(null)}
                                  className="min-h-[38px] px-2 text-xs text-zinc-500 sm:h-8 sm:min-h-0 dark:text-zinc-400"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <Link
                                href={`/portfolio/${p.slug}`}
                                className="group inline-flex min-w-0 items-center gap-2 text-left"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                                />
                                <span className="truncate text-[13.5px] font-medium text-zinc-950 group-hover:underline dark:text-zinc-50">
                                  {p.display_model_name}
                                </span>
                                <span className="hidden truncate text-xs text-zinc-400 sm:inline dark:text-zinc-500">
                                  · {p.title}
                                </span>
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition-colors group-hover:text-zinc-700 dark:text-zinc-600 dark:group-hover:text-zinc-300" />
                              </Link>
                            )}
                            <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {formatDisplayDate(p.t0_price_date)} ·{' '}
                              {p.stocks_count} stocks
                            </p>
                          </div>

                          <div className="grid grid-cols-4 gap-3 pl-4 font-mono text-[11px] tabular-nums sm:flex sm:items-center sm:gap-5 sm:pl-0">
                            <div className="text-left sm:text-right">
                              <span className="block font-sans text-[10px] text-zinc-400 sm:hidden">
                                Inception
                              </span>
                              <span
                                className={`font-medium ${returnColorClass(p.sinceInceptionPct)}`}
                              >
                                {formatReturnText(p.sinceInceptionPct)}
                              </span>
                              {p.alphaSinceInceptionPct !== null ? (
                                <span className="block text-[10px] text-zinc-400">
                                  {formatReturnText(p.alphaSinceInceptionPct)} vs
                                  idx
                                </span>
                              ) : null}
                            </div>
                            <div className="text-left sm:text-right">
                              <span className="block font-sans text-[10px] text-zinc-400 sm:hidden">
                                3M
                              </span>
                              <span className={returnColorClass(p.return3mPct)}>
                                {formatReturnText(p.return3mPct)}
                              </span>
                            </div>
                            <div className="text-left sm:text-right">
                              <span className="block font-sans text-[10px] text-zinc-400 sm:hidden">
                                6M
                              </span>
                              <span className={returnColorClass(p.return6mPct)}>
                                {formatReturnText(p.return6mPct)}
                              </span>
                            </div>
                            <div className="text-left sm:text-right">
                              <span className="block font-sans text-[10px] text-zinc-400 sm:hidden">
                                1Y
                              </span>
                              <span className={returnColorClass(p.return1yPct)}>
                                {formatReturnText(p.return1yPct)}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-3 pl-4 text-xs sm:pl-0">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  disabled={deletingSlug === p.slug}
                                  onClick={() => void handleDelete(p.slug)}
                                  className="min-h-[38px] font-medium text-rose-700 hover:underline disabled:opacity-50 sm:min-h-0 dark:text-rose-400"
                                >
                                  {deletingSlug === p.slug
                                    ? 'Deleting...'
                                    : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSlug(null)}
                                  className="min-h-[38px] text-zinc-500 sm:min-h-0 dark:text-zinc-400"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : !isRenaming ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionError(null);
                                    setConfirmDeleteSlug(null);
                                    setRenamingSlug(p.slug);
                                    setRenameValue(p.title);
                                  }}
                                  className="min-h-[38px] text-zinc-500 hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                                >
                                  Rename
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionError(null);
                                    setRenamingSlug(null);
                                    setConfirmDeleteSlug(p.slug);
                                  }}
                                  className="min-h-[38px] text-zinc-500 hover:text-rose-700 sm:min-h-0 dark:text-zinc-400 dark:hover:text-rose-400"
                                >
                                  Delete
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
