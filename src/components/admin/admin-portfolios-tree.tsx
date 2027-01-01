'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { PromptGroupPolarity, PromptGroupVisibility } from '@/db/schema';
import { formatDisplayDate } from '@/lib/format';
import {
  formatDisplayModelName,
  getModelProviderMeta,
} from '@/lib/llm/display';
import type { MarketCode } from '@/lib/markets/registry';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';
import { CANONICAL_UNIVERSE_LABELS } from '@/lib/prompt-groups/helpers';
import type { AdminPromptGroupItem } from '@/lib/prompt-groups/server';

export function isOrphanedPublicGroup(
  group: Pick<AdminPromptGroupItem, 'visibility'>,
  childPortfolios: ReadonlyArray<Pick<AdminPortfolioListItem, 'is_hidden'>>
): boolean {
  return (
    group.visibility === 'public' &&
    childPortfolios.length >= 1 &&
    childPortfolios.every((p) => p.is_hidden)
  );
}

interface AdminPortfoliosTreeProps {
  promptGroups: AdminPromptGroupItem[];
  portfolios: AdminPortfolioListItem[];
  togglingGroupVisibilityId: string | null;
  togglingPortfolioVisibilityId: string | null;
  savingGroupId: string | null;
  reassigningPortfolioId: string | null;
  savingRenameSlug: string | null;
  deletingSlug: string | null;
  groupManageError: string | null;
  visibilityNotice: string | null;
  renameError: string | null;
  deleteError: string | null;
  onClearErrors: () => void;
  onToggleGroupVisibility: (
    groupId: string,
    nextVisibility: PromptGroupVisibility
  ) => Promise<void>;
  onSaveGroupEdit: (
    groupId: string,
    payload: {
      display_title: string;
      universe_label: string | null;
      target_stock_count: number | null;
      polarity: PromptGroupPolarity;
      canonical_prompt: string;
    }
  ) => Promise<boolean>;
  onTogglePortfolioVisibility: (
    portfolioId: string,
    nextHidden: boolean
  ) => Promise<void>;
  onReassignPortfolioGroup: (
    portfolioId: string,
    nextGroupId: string
  ) => Promise<boolean>;
  onRenamePortfolio: (slug: string, nextTitle: string) => Promise<boolean>;
  onDeletePortfolio: (slug: string) => Promise<boolean>;
}

export function AdminPortfoliosTree({
  promptGroups,
  portfolios,
  togglingGroupVisibilityId,
  togglingPortfolioVisibilityId,
  savingGroupId,
  reassigningPortfolioId,
  savingRenameSlug,
  deletingSlug,
  groupManageError,
  visibilityNotice,
  renameError,
  deleteError,
  onClearErrors,
  onToggleGroupVisibility,
  onSaveGroupEdit,
  onTogglePortfolioVisibility,
  onReassignPortfolioGroup,
  onRenamePortfolio,
  onDeletePortfolio,
}: AdminPortfoliosTreeProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<
    'all' | PromptGroupVisibility
  >('all');
  const [marketFilter, setMarketFilter] = useState<'all' | MarketCode>('all');

  // Default expand groups with > 1 portfolio; collapse single-portfolio groups.
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => {
    const counts = new Map<string, number>();
    for (const p of portfolios) {
      if (!p.prompt_group_id) continue;
      counts.set(p.prompt_group_id, (counts.get(p.prompt_group_id) ?? 0) + 1);
    }
    const defaults = new Set<string>();
    for (const g of promptGroups) {
      const count = counts.get(g.id) ?? g.portfolio_count;
      if (count > 1) defaults.add(g.id);
    }
    return defaults;
  });

  // Inline group edit state
  const [groupEditId, setGroupEditId] = useState<string | null>(null);
  const [groupEditTitle, setGroupEditTitle] = useState('');
  const [groupEditUniverse, setGroupEditUniverse] = useState('');
  const [groupEditTargetCount, setGroupEditTargetCount] = useState('');
  const [groupEditPolarity, setGroupEditPolarity] =
    useState<PromptGroupPolarity>('long');
  const [groupEditPrompt, setGroupEditPrompt] = useState('');

  // Inline child action state
  const [movingPortfolioId, setMovingPortfolioId] = useState<string | null>(
    null
  );
  const [moveTargetGroupId, setMoveTargetGroupId] = useState<string>('');
  const [renamingSlug, setRenamingSlug] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(
    null
  );

  const portfoliosByGroup = useMemo(() => {
    const map = new Map<string, AdminPortfolioListItem[]>();
    for (const p of portfolios) {
      if (!p.prompt_group_id) continue;
      const arr = map.get(p.prompt_group_id) ?? [];
      arr.push(p);
      map.set(p.prompt_group_id, arr);
    }
    return map;
  }, [portfolios]);

  const ungroupedPortfolios = useMemo(
    () => portfolios.filter((p) => !p.prompt_group_id),
    [portfolios]
  );

  const visibilityCounts = useMemo(() => {
    const publicGroups = promptGroups.filter(
      (g) => g.visibility === 'public'
    ).length;
    const hiddenGroups = promptGroups.filter(
      (g) => g.visibility === 'hidden'
    ).length;
    return {
      allGroups: promptGroups.length,
      publicGroups,
      hiddenGroups,
    };
  }, [promptGroups]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesPortfolio = useMemo(() => {
    return (p: AdminPortfolioListItem) => {
      if (!normalizedQuery) return true;
      return (
        p.title.toLowerCase().includes(normalizedQuery) ||
        p.model_id.toLowerCase().includes(normalizedQuery) ||
        formatDisplayModelName(p.model_id)
          .toLowerCase()
          .includes(normalizedQuery) ||
        p.slug.toLowerCase().includes(normalizedQuery)
      );
    };
  }, [normalizedQuery]);

  const filteredGroups = useMemo(() => {
    return promptGroups
      .filter((g) => {
        if (marketFilter !== 'all' && (g.market ?? 'IN') !== marketFilter) {
          return false;
        }
        if (visibilityFilter === 'all') return true;
        return g.visibility === visibilityFilter;
      })
      .map((g) => {
        const allChildren = portfoliosByGroup.get(g.id) ?? [];
        if (!normalizedQuery) {
          return {
            group: g,
            allChildren,
            visibleChildren: allChildren,
            searchMatchedGroup: false,
          };
        }
        const groupMatches =
          g.display_title.toLowerCase().includes(normalizedQuery) ||
          g.canonical_prompt.toLowerCase().includes(normalizedQuery) ||
          (g.universe_label ?? '').toLowerCase().includes(normalizedQuery);
        const matchingChildren = allChildren.filter(matchesPortfolio);
        if (!groupMatches && matchingChildren.length === 0) {
          return null;
        }
        return {
          group: g,
          allChildren,
          visibleChildren: groupMatches ? allChildren : matchingChildren,
          searchMatchedGroup: true,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [
    promptGroups,
    marketFilter,
    visibilityFilter,
    portfoliosByGroup,
    normalizedQuery,
    matchesPortfolio,
  ]);

  const visibleUngrouped = useMemo(() => {
    const base = ungroupedPortfolios.filter((p) => {
      if (marketFilter !== 'all' && (p.market ?? 'IN') !== marketFilter) {
        return false;
      }
      if (visibilityFilter === 'hidden') return p.is_hidden;
      if (visibilityFilter === 'public') return !p.is_hidden;
      return true;
    });
    return normalizedQuery ? base.filter(matchesPortfolio) : base;
  }, [ungroupedPortfolios, marketFilter, visibilityFilter, normalizedQuery, matchesPortfolio]);

  const allFilteredExpanded =
    filteredGroups.length > 0 &&
    filteredGroups.every(
      (entry) =>
        Boolean(normalizedQuery) || expandedGroupIds.has(entry.group.id)
    );

  function toggleGroupExpanded(groupId: string) {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleExpandCollapseAll() {
    if (allFilteredExpanded) {
      setExpandedGroupIds(new Set());
    } else {
      setExpandedGroupIds(
        new Set([
          ...expandedGroupIds,
          ...filteredGroups.map((entry) => entry.group.id),
        ])
      );
    }
  }

  function renderPortfolioRow(p: AdminPortfolioListItem) {
    const providerMeta = getModelProviderMeta(p.model_id);
    const displayModel = formatDisplayModelName(p.model_id);
    const isMoving = movingPortfolioId === p.id;
    const isRenaming = renamingSlug === p.slug;
    const isConfirmingDelete = confirmDeleteSlug === p.slug;

    return (
      <div key={p.id} className="space-y-2.5 px-4 py-3 sm:px-5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={renameValue}
                  autoFocus
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void (async () => {
                        const ok = await onRenamePortfolio(p.slug, renameValue);
                        if (ok) {
                          setRenamingSlug(null);
                          setRenameValue('');
                        }
                      })();
                    }
                    if (e.key === 'Escape') {
                      setRenamingSlug(null);
                      onClearErrors();
                    }
                  }}
                  aria-label={`New title for ${p.title}`}
                  className="h-10 w-full rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:min-w-[220px] sm:flex-1 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50 dark:focus:border-zinc-400"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingRenameSlug === p.slug}
                    onClick={async () => {
                      const ok = await onRenamePortfolio(p.slug, renameValue);
                      if (ok) {
                        setRenamingSlug(null);
                        setRenameValue('');
                      }
                    }}
                    className="min-h-[38px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-7 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                  >
                    {savingRenameSlug === p.slug ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    disabled={savingRenameSlug === p.slug}
                    onClick={() => {
                      setRenamingSlug(null);
                      onClearErrors();
                    }}
                    className="inline-flex min-h-[38px] items-center rounded-md px-2 text-xs text-zinc-500 hover:text-zinc-950 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  aria-hidden="true"
                  title={providerMeta.label}
                  className={`h-2 w-2 shrink-0 rounded-full ${providerMeta.dotClass}`}
                />
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {displayModel}
                </span>
                <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                  ·
                </span>
                <Link
                  href={`/portfolio/${p.slug}`}
                  className="min-w-0 truncate text-xs font-medium text-zinc-950 hover:underline dark:text-zinc-50"
                >
                  {p.title}
                </Link>
                {p.is_hidden ? (
                  <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25">
                    Hidden
                  </span>
                ) : null}
                {p.is_demo_seed ? (
                  <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700/80">
                    Demo
                  </span>
                ) : null}
              </div>
            )}

            <p className="mt-0.5 pl-4 font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
              {formatDisplayDate(p.t0_price_date)} · {p.stocks_count} stock
              {p.stocks_count === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 pl-4 text-xs sm:pl-0 sm:gap-x-3">
            {!isRenaming && !isMoving && !isConfirmingDelete ? (
              <>
                <button
                  type="button"
                  disabled={togglingPortfolioVisibilityId === p.id}
                  onClick={() =>
                    void onTogglePortfolioVisibility(p.id, !p.is_hidden)
                  }
                  className="inline-flex min-h-[38px] items-center text-zinc-500 transition-colors hover:text-zinc-950 disabled:opacity-40 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  {p.is_hidden ? 'Unhide' : 'Hide'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearErrors();
                    setRenamingSlug(null);
                    setConfirmDeleteSlug(null);
                    setMovingPortfolioId(p.id);
                    setMoveTargetGroupId(p.prompt_group_id ?? '');
                  }}
                  className="inline-flex min-h-[38px] items-center text-zinc-500 transition-colors hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Move
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearErrors();
                    setMovingPortfolioId(null);
                    setConfirmDeleteSlug(null);
                    setRenamingSlug(p.slug);
                    setRenameValue(p.title);
                  }}
                  className="inline-flex min-h-[38px] items-center text-zinc-500 transition-colors hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Rename
                </button>
                <button
                  type="button"
                  disabled={deletingSlug !== null}
                  onClick={() => {
                    onClearErrors();
                    setMovingPortfolioId(null);
                    setRenamingSlug(null);
                    setConfirmDeleteSlug(p.slug);
                  }}
                  className="inline-flex min-h-[38px] items-center text-zinc-500 transition-colors hover:text-rose-700 disabled:opacity-40 sm:min-h-0 dark:text-zinc-400 dark:hover:text-rose-400"
                >
                  Delete
                </button>
              </>
            ) : isConfirmingDelete ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={deletingSlug === p.slug}
                  onClick={async () => {
                    const ok = await onDeletePortfolio(p.slug);
                    if (ok) setConfirmDeleteSlug(null);
                  }}
                  className="inline-flex min-h-[38px] items-center font-medium text-rose-700 hover:underline disabled:opacity-50 sm:min-h-0 dark:text-rose-400"
                >
                  {deletingSlug === p.slug ? 'Deleting...' : 'Confirm delete'}
                </button>
                <button
                  type="button"
                  disabled={deletingSlug === p.slug}
                  onClick={() => setConfirmDeleteSlug(null)}
                  className="inline-flex min-h-[38px] items-center text-zinc-500 hover:text-zinc-950 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Cancel
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {isMoving ? (
          <div className="flex flex-col gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-2.5 sm:ml-4 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-950/60">
            <select
              aria-label={`Move ${p.title} to prompt group`}
              value={moveTargetGroupId}
              disabled={reassigningPortfolioId === p.id}
              onChange={(e) => setMoveTargetGroupId(e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-400 dark:focus:bg-zinc-900"
            >
              <option value="">Ungrouped</option>
              {promptGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.display_title}
                  {g.visibility === 'hidden' ? ' [Hidden]' : ''}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={reassigningPortfolioId === p.id}
                onClick={async () => {
                  const ok = await onReassignPortfolioGroup(
                    p.id,
                    moveTargetGroupId
                  );
                  if (ok) setMovingPortfolioId(null);
                }}
                className="min-h-[38px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-8 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
              >
                {reassigningPortfolioId === p.id ? 'Moving...' : 'Save'}
              </button>
              <button
                type="button"
                disabled={reassigningPortfolioId === p.id}
                onClick={() => setMovingPortfolioId(null)}
                className="inline-flex min-h-[38px] items-center rounded-md px-2 text-xs text-zinc-500 hover:text-zinc-950 sm:h-8 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search prompts or models..."
            aria-label="Search groups, prompts, or models"
            className="h-10 w-full rounded-lg border border-zinc-200 bg-white pr-8 pl-9 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchQuery('')}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end sm:gap-3">
          <div
            role="group"
            aria-label="Filter prompt groups by market"
            className="inline-flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800/80"
          >
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'IN', label: 'IN' },
                { key: 'US', label: 'US' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={marketFilter === tab.key}
                onClick={() => setMarketFilter(tab.key)}
                className={`min-h-[36px] rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 ${
                  marketFilter === tab.key
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter prompt groups by visibility"
            className="inline-flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800/80"
          >
            {(
              [
                { key: 'all', label: `All (${visibilityCounts.allGroups})` },
                {
                  key: 'public',
                  label: `Public (${visibilityCounts.publicGroups})`,
                },
                {
                  key: 'hidden',
                  label: `Hidden (${visibilityCounts.hiddenGroups})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={visibilityFilter === tab.key}
                onClick={() => setVisibilityFilter(tab.key)}
                className={`min-h-[36px] rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 ${
                  visibilityFilter === tab.key
                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {filteredGroups.length > 0 && !normalizedQuery ? (
            <button
              type="button"
              onClick={handleExpandCollapseAll}
              className="inline-flex min-h-[36px] items-center rounded-lg px-2 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 sm:min-h-0 sm:py-1.5 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
            >
              {allFilteredExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          ) : null}
        </div>
      </div>

      {/* Notices & errors */}
      {groupManageError ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">
          {groupManageError}
        </p>
      ) : null}
      {renameError ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">{renameError}</p>
      ) : null}
      {deleteError ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">{deleteError}</p>
      ) : null}
      {visibilityNotice ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          {visibilityNotice}
        </p>
      ) : null}

      {/* Prompt Group Accordion Cards */}
      {filteredGroups.length === 0 && visibleUngrouped.length === 0 ? (
        <div className="rounded-xl border border-zinc-200/80 bg-white px-5 py-10 text-center text-xs text-zinc-500 dark:border-zinc-800/90 dark:bg-zinc-900 dark:text-zinc-400">
          {promptGroups.length === 0 && portfolios.length === 0
            ? 'No locked portfolios yet. Create one in the Generate tab.'
            : 'No prompt groups or portfolios match the current filter.'}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredGroups.map(({ group: g, allChildren, visibleChildren }) => {
            const isExpanded =
              Boolean(normalizedQuery) || expandedGroupIds.has(g.id);
            const isEditing = groupEditId === g.id;
            const orphanedPublic = isOrphanedPublicGroup(g, allChildren);

            return (
              <section
                key={g.id}
                className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                {/* Header */}
                <div className="p-4 sm:px-5">
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={groupEditTitle}
                        onChange={(e) => setGroupEditTitle(e.target.value)}
                        aria-label="Prompt group display title"
                        className="h-10 w-full rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
                      />
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <select
                          value={groupEditUniverse}
                          onChange={(e) => setGroupEditUniverse(e.target.value)}
                          aria-label="Prompt group universe"
                          className="h-10 rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-950"
                        >
                          <option value="">No universe label</option>
                          {CANONICAL_UNIVERSE_LABELS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={groupEditTargetCount}
                          onChange={(e) =>
                            setGroupEditTargetCount(e.target.value)
                          }
                          placeholder="Target stocks"
                          aria-label="Target stock count"
                          className="h-10 rounded-md border border-zinc-300 bg-white px-2.5 font-mono text-base tabular-nums text-zinc-950 focus:border-zinc-900 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
                        />
                        <select
                          value={groupEditPolarity}
                          onChange={(e) =>
                            setGroupEditPolarity(
                              e.target.value as PromptGroupPolarity
                            )
                          }
                          aria-label="Prompt group polarity"
                          className="h-10 rounded-md border border-zinc-300 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-950"
                        >
                          <option value="long">Long</option>
                          <option value="bearish_watchlist">
                            Bearish Watchlist
                          </option>
                        </select>
                      </div>
                      <textarea
                        rows={3}
                        value={groupEditPrompt}
                        onChange={(e) => setGroupEditPrompt(e.target.value)}
                        aria-label="Canonical prompt text"
                        className="w-full resize-none rounded-md border border-zinc-300 bg-white p-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingGroupId === g.id}
                          onClick={async () => {
                            const parsedTarget = groupEditTargetCount.trim()
                              ? Number(groupEditTargetCount.trim())
                              : null;
                            const ok = await onSaveGroupEdit(g.id, {
                              display_title: groupEditTitle,
                              universe_label: groupEditUniverse.trim() || null,
                              target_stock_count:
                                parsedTarget !== null &&
                                Number.isFinite(parsedTarget) &&
                                parsedTarget > 0
                                  ? Math.round(parsedTarget)
                                  : null,
                              polarity: groupEditPolarity,
                              canonical_prompt: groupEditPrompt,
                            });
                            if (ok) setGroupEditId(null);
                          }}
                          className="min-h-[38px] rounded-md bg-zinc-950 px-3 text-xs font-medium text-white disabled:opacity-50 sm:h-7 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
                        >
                          {savingGroupId === g.id ? 'Saving...' : 'Save group'}
                        </button>
                        <button
                          type="button"
                          disabled={savingGroupId === g.id}
                          onClick={() => {
                            setGroupEditId(null);
                            onClearErrors();
                          }}
                          className="inline-flex min-h-[38px] items-center px-2 text-xs text-zinc-500 hover:text-zinc-950 sm:h-7 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleGroupExpanded(g.id)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                      >
                        {isExpanded ? (
                          <ChevronDown
                            aria-hidden="true"
                            className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500"
                          />
                        ) : (
                          <ChevronRight
                            aria-hidden="true"
                            className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                              {g.display_title}
                            </span>
                            <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                              {g.market ?? 'IN'}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                                g.visibility === 'public'
                                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-500/25'
                                  : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/25'
                              }`}
                            >
                              {g.visibility === 'public' ? 'Public' : 'Hidden'}
                            </span>
                            {g.owner_user_id ? (
                              <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                                Community
                                {g.author_display_name
                                  ? ` · ${g.author_display_name}`
                                  : ''}
                              </span>
                            ) : null}
                            {g.polarity === 'bearish_watchlist' ? (
                              <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-700 ring-1 ring-inset ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700">
                                Bearish Watchlist
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {allChildren.length} portfolio
                            {allChildren.length === 1 ? '' : 's'}
                            {g.universe_label ? ` · ${g.universe_label}` : ''}
                            {g.target_stock_count
                              ? ` · ${g.target_stock_count} stocks`
                              : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex shrink-0 flex-wrap items-center gap-2 pl-6 sm:pl-0">
                        <div
                          role="group"
                          aria-label={`Visibility for ${g.display_title}`}
                          className="inline-flex h-8 items-center rounded-md bg-zinc-100 p-0.5 sm:h-7 dark:bg-zinc-800"
                        >
                          <button
                            type="button"
                            disabled={togglingGroupVisibilityId === g.id}
                            aria-pressed={g.visibility === 'public'}
                            onClick={() =>
                              g.visibility !== 'public' &&
                              void onToggleGroupVisibility(g.id, 'public')
                            }
                            className={`h-full rounded px-2 text-[11px] transition-all disabled:opacity-50 ${
                              g.visibility === 'public'
                                ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                            }`}
                          >
                            Public
                          </button>
                          <button
                            type="button"
                            disabled={togglingGroupVisibilityId === g.id}
                            aria-pressed={g.visibility === 'hidden'}
                            onClick={() =>
                              g.visibility !== 'hidden' &&
                              void onToggleGroupVisibility(g.id, 'hidden')
                            }
                            className={`h-full rounded px-2 text-[11px] transition-all disabled:opacity-50 ${
                              g.visibility === 'hidden'
                                ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                            }`}
                          >
                            Hidden
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onClearErrors();
                            setGroupEditId(g.id);
                            setGroupEditTitle(g.display_title);
                            setGroupEditUniverse(g.universe_label ?? '');
                            setGroupEditTargetCount(
                              g.target_stock_count
                                ? String(g.target_stock_count)
                                : ''
                            );
                            setGroupEditPolarity(g.polarity);
                            setGroupEditPrompt(g.canonical_prompt);
                          }}
                          className="inline-flex min-h-[36px] items-center rounded-md px-2 text-xs text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 sm:min-h-0 sm:py-1 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Orphaned visibility warning */}
                  {!isEditing && orphanedPublic ? (
                    <div
                      role="status"
                      className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 sm:ml-6 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0"
                        />
                        <span>All models hidden — not shown on /</span>
                      </span>
                      <button
                        type="button"
                        disabled={togglingGroupVisibilityId === g.id}
                        onClick={() =>
                          void onToggleGroupVisibility(g.id, 'hidden')
                        }
                        className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80 disabled:opacity-50"
                      >
                        Hide group
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Expanded child portfolio rows */}
                {isExpanded ? (
                  <div className="divide-y divide-zinc-100 border-t border-zinc-100 bg-zinc-50/40 dark:divide-zinc-800/70 dark:border-zinc-800 dark:bg-zinc-950/35">
                    {visibleChildren.length === 0 ? (
                      <p className="px-5 py-3 text-xs text-zinc-400 dark:text-zinc-500">
                        No portfolios assigned to this group yet.
                      </p>
                    ) : (
                      visibleChildren.map(renderPortfolioRow)
                    )}
                  </div>
                ) : null}
              </section>
            );
          })}

          {/* Conditional Ungrouped Portfolios Card */}
          {visibleUngrouped.length > 0 ? (
            <section className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
              <div className="border-b border-zinc-100 px-4 py-3.5 sm:px-5 dark:border-zinc-800">
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Ungrouped Portfolios
                </h2>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                  {visibleUngrouped.length} portfolio
                  {visibleUngrouped.length === 1 ? '' : 's'} not assigned to a
                  prompt group
                </p>
              </div>
              <div className="divide-y divide-zinc-100 bg-zinc-50/40 dark:divide-zinc-800/70 dark:bg-zinc-950/35">
                {visibleUngrouped.map(renderPortfolioRow)}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
