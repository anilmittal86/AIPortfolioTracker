'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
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

const DESKTOP_GRID_COLS =
  'md:grid md:grid-cols-[minmax(0,1fr)_156px_72px_72px_72px_88px] md:items-center md:gap-3';

function returnPillClass(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) {
    return 'bg-zinc-100 text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800/80 dark:text-zinc-300 dark:ring-zinc-700/80';
  }
  if (value > 0) {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-500/25';
  }
  return 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15 dark:bg-rose-950/50 dark:text-rose-400 dark:ring-rose-500/25';
}

function shortBenchmarkLabel(market: MarketCode): string {
  return market === 'US' ? 'vs. S&P 500' : 'vs. Nifty 500';
}

export function UserPortfoliosList({
  promptGroups,
  defaultAuthorName,
  onChanged,
}: UserPortfoliosListProps) {
  const [marketFilter, setMarketFilter] = useState<'ALL' | MarketCode>('ALL');
  const [expandedPromptIds, setExpandedPromptIds] = useState<Set<string>>(
    () => new Set()
  );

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

  function togglePromptExpanded(groupId: string) {
    setExpandedPromptIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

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
    <section className="space-y-3">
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
                  ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-none'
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
        <div className="rounded-xl border border-zinc-200/80 bg-white px-5 py-10 text-center text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none">
          {promptGroups.length === 0
            ? 'No locked portfolios yet. Run a prompt above and lock the preview to start live tracking.'
            : 'No portfolios match the selected market.'}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Shared Column Header Strip (Desktop md+) */}
          <div
            aria-hidden="true"
            className="hidden rounded-lg border border-zinc-200/80 bg-[#F9F9FB]/95 px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 md:block dark:border-zinc-800/80 dark:bg-zinc-950/90 dark:text-zinc-400"
          >
            <div className={DESKTOP_GRID_COLS}>
              <div>Model &amp; Start Date</div>
              <div className="text-right">Since Inception</div>
              <div className="text-right">3M</div>
              <div className="text-right">6M</div>
              <div className="text-right">1Y</div>
              <div />
            </div>
          </div>

          {filteredGroups.map((group) => {
            const marketCfg = getMarketConfig(group.market);
            const benchLabel = shortBenchmarkLabel(group.market);
            const isSubmittingHere = submitGroupId === group.id;
            const isPromptExpanded = expandedPromptIds.has(group.id);
            const isLongPrompt =
              group.canonical_prompt.length > 110 ||
              group.canonical_prompt.includes('\n');
            const modelCountLabel = `${group.portfolios.length} model${
              group.portfolios.length === 1 ? '' : 's'
            }`;
            const metaParts = [
              modelCountLabel,
              group.universe_label,
              group.target_stock_count
                ? `${group.target_stock_count} stocks`
                : null,
            ].filter(Boolean);

            return (
              <div
                key={group.id}
                className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                {/* Prompt Group Card Header */}
                <div className="flex flex-col gap-3 border-b border-zinc-100 bg-zinc-50/60 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-5 dark:border-zinc-800/80 dark:bg-zinc-900/80">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-zinc-950 sm:text-[15px] dark:text-zinc-50">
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

                    <p className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {metaParts.join(' · ')}
                    </p>

                    <div className="pt-0.5">
                      <p
                        className={`text-xs leading-relaxed text-zinc-600 dark:text-zinc-400 ${
                          isPromptExpanded
                            ? 'whitespace-pre-wrap'
                            : 'line-clamp-2'
                        }`}
                      >
                        {group.canonical_prompt}
                      </p>
                      {isLongPrompt ? (
                        <button
                          type="button"
                          aria-expanded={isPromptExpanded}
                          onClick={() => togglePromptExpanded(group.id)}
                          className="mt-1 text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                        >
                          {isPromptExpanded ? 'Hide prompt' : 'View prompt'}
                        </button>
                      ) : null}
                    </div>

                    {group.publish_status === 'rejected' &&
                    group.publish_rejection_reason ? (
                      <p className="pt-0.5 text-[11px] text-rose-700 dark:text-rose-400">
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
                        className="inline-flex min-h-[38px] items-center rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:min-h-0 sm:py-1.5 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-600"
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
                        className="inline-flex min-h-[38px] items-center px-2 text-xs text-zinc-500 transition-colors hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        {withdrawingGroupId === group.id
                          ? 'Withdrawing...'
                          : 'Withdraw'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Inline Submit Author Name Form */}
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

                {/* Model Rows */}
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {group.portfolios.map((p) => {
                    const providerMeta = getModelProviderMeta(
                      p.model_id,
                      p.model_provider
                    );
                    const isRenaming = renamingSlug === p.slug;
                    const isConfirmingDelete = confirmDeleteSlug === p.slug;
                    const startedText = `Started ${formatDisplayDate(p.t0_price_date)} · ${p.stocks_count} stock${
                      p.stocks_count === 1 ? '' : 's'
                    }`;

                    if (isRenaming) {
                      return (
                        <div key={p.id} className="px-4 py-3 sm:px-5">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={renameValue}
                              autoFocus
                              aria-label={`New title for ${p.display_model_name}`}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleRename(p.slug);
                                }
                                if (e.key === 'Escape') {
                                  setRenamingSlug(null);
                                }
                              }}
                              className="h-10 min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 dark:focus:border-zinc-400"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={savingSlug === p.slug}
                                onClick={() => void handleRename(p.slug)}
                                className="min-h-[38px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                              >
                                {savingSlug === p.slug ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={savingSlug === p.slug}
                                onClick={() => setRenamingSlug(null)}
                                className="min-h-[38px] px-2 text-xs text-zinc-500 hover:text-zinc-950 sm:h-8 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={p.id}
                        className="px-4 py-3.5 transition-colors hover:bg-zinc-50/80 sm:px-5 dark:hover:bg-zinc-800/40"
                      >
                        {/* Mobile Two-Line Layout (< md) */}
                        <div className="space-y-1.5 md:hidden">
                          <div className="flex items-center justify-between gap-3">
                            <Link
                              href={`/portfolio/${p.slug}`}
                              className="group flex min-w-0 flex-1 items-center gap-2"
                            >
                              <span
                                title={providerMeta.label}
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                              />
                              <span className="truncate text-[13.5px] font-medium text-zinc-950 group-hover:underline dark:text-zinc-50">
                                {p.display_model_name}
                              </span>
                              <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                {providerMeta.label}
                              </span>
                            </Link>

                            <span
                              className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${returnPillClass(
                                p.sinceInceptionPct
                              )}`}
                            >
                              {formatReturnText(p.sinceInceptionPct)}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 pl-4">
                            <p className="min-w-0 truncate font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {startedText}
                              {p.alphaSinceInceptionPct !== null
                                ? ` · ${formatReturnText(p.alphaSinceInceptionPct)} ${benchLabel}`
                                : ''}
                            </p>

                            <div className="flex shrink-0 items-center gap-2">
                              {isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={deletingSlug === p.slug}
                                    onClick={() => void handleDelete(p.slug)}
                                    className="min-h-[32px] text-[11px] font-medium text-rose-700 hover:underline disabled:opacity-50 dark:text-rose-400"
                                  >
                                    {deletingSlug === p.slug
                                      ? 'Deleting...'
                                      : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSlug(null)}
                                    className="min-h-[32px] text-[11px] text-zinc-500 dark:text-zinc-400"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    aria-label={`Rename ${p.display_model_name}`}
                                    title="Rename portfolio"
                                    onClick={() => {
                                      setActionError(null);
                                      setConfirmDeleteSlug(null);
                                      setRenamingSlug(p.slug);
                                      setRenameValue(p.title);
                                    }}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                  >
                                    <Pencil
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Delete ${p.display_model_name}`}
                                    title="Delete portfolio"
                                    onClick={() => {
                                      setActionError(null);
                                      setRenamingSlug(null);
                                      setConfirmDeleteSlug(p.slug);
                                    }}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-700 dark:text-zinc-500 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                                  >
                                    <Trash2
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Desktop Aligned Fixed-Width Grid (md+) */}
                        <div className={`hidden ${DESKTOP_GRID_COLS}`}>
                          <Link
                            href={`/portfolio/${p.slug}`}
                            className="group block min-w-0 focus-visible:outline-none"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                title={providerMeta.label}
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                              />
                              <span className="truncate text-[13.5px] font-medium text-zinc-950 group-hover:underline group-focus-visible:underline dark:text-zinc-50">
                                {p.display_model_name}
                              </span>
                              <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                {providerMeta.label}
                              </span>
                            </div>
                            <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {startedText}
                            </p>
                          </Link>

                          <div className="text-right">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[13px] font-medium tabular-nums ${returnPillClass(
                                p.sinceInceptionPct
                              )}`}
                            >
                              {formatReturnText(p.sinceInceptionPct)}
                            </span>
                            {p.alphaSinceInceptionPct !== null ? (
                              <span className="mt-0.5 block whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                                {formatReturnText(p.alphaSinceInceptionPct)}{' '}
                                {benchLabel}
                              </span>
                            ) : null}
                          </div>

                          <div
                            className={`text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                              p.return3mPct
                            )}`}
                          >
                            {formatReturnText(p.return3mPct)}
                          </div>

                          <div
                            className={`text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                              p.return6mPct
                            )}`}
                          >
                            {formatReturnText(p.return6mPct)}
                          </div>

                          <div
                            className={`text-right font-mono text-[13px] tabular-nums ${returnColorClass(
                              p.return1yPct
                            )}`}
                          >
                            {formatReturnText(p.return1yPct)}
                          </div>

                          <div className="flex items-center justify-end gap-1 border-l border-zinc-200/70 pl-3 dark:border-zinc-800/80">
                            {isConfirmingDelete ? (
                              <div className="flex flex-col items-end gap-0.5 text-[11px]">
                                <button
                                  type="button"
                                  disabled={deletingSlug === p.slug}
                                  onClick={() => void handleDelete(p.slug)}
                                  className="font-medium text-rose-700 hover:underline disabled:opacity-50 dark:text-rose-400"
                                >
                                  {deletingSlug === p.slug
                                    ? 'Deleting...'
                                    : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSlug(null)}
                                  className="text-zinc-400 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-100"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Rename ${p.display_model_name}`}
                                  title="Rename portfolio"
                                  onClick={() => {
                                    setActionError(null);
                                    setConfirmDeleteSlug(null);
                                    setRenamingSlug(p.slug);
                                    setRenameValue(p.title);
                                  }}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                                >
                                  <Pencil
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5"
                                  />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${p.display_model_name}`}
                                  title="Delete portfolio"
                                  onClick={() => {
                                    setActionError(null);
                                    setRenamingSlug(null);
                                    setConfirmDeleteSlug(p.slug);
                                  }}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-700 dark:text-zinc-500 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                                >
                                  <Trash2
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5"
                                  />
                                </button>
                              </>
                            )}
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
