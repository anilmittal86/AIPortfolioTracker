import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseAdminTabParam } from '@/components/admin-client';
import { AdminJobsPanel } from '@/components/admin/admin-jobs-panel';
import {
  AdminPortfoliosTree,
  isOrphanedPublicGroup,
} from '@/components/admin/admin-portfolios-tree';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';
import type { AdminPromptGroupItem } from '@/lib/prompt-groups/server';

const noop = () => undefined;
const asyncNoop = async () => undefined;
const asyncTrue = async () => true;

function makeGroup(
  overrides: Partial<AdminPromptGroupItem> = {}
): AdminPromptGroupItem {
  return {
    id: 'grp-1',
    slug: 'nifty-500-garp-quality',
    display_title: 'Nifty 500 · GARP Quality',
    canonical_prompt: 'Pick 25 Nifty 500 GARP stocks.',
    prompt_hash: 'abc123',
    owner_user_id: null,
    author_display_name: null,
    publish_status: 'private',
    universe_label: 'Nifty 500',
    market: 'IN',
    target_stock_count: 25,
    polarity: 'long',
    visibility: 'public',
    portfolio_count: 2,
    created_at: '2026-12-20T00:00:00.000Z',
    updated_at: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makePortfolio(
  overrides: Partial<AdminPortfolioListItem> = {}
): AdminPortfolioListItem {
  return {
    id: 'pf-1',
    slug: 'nifty-500-garp-gemini',
    title: 'Nifty 500 GARP — Gemini',
    prompt_group_id: 'grp-1',
    prompt_group_title: 'Nifty 500 · GARP Quality',
    market: 'IN',
    model_id: 'gemini-4-neon',
    t0_price_date: '2026-12-20',
    created_at: '2026-12-20T00:00:00.000Z',
    is_demo_seed: false,
    is_hidden: true,
    stocks_count: 25,
    ...overrides,
  };
}

describe('admin tab & portfolio tree helpers', () => {
  it('parses URL tab parameter safely and falls back to generate', () => {
    expect(parseAdminTabParam('generate')).toBe('generate');
    expect(parseAdminTabParam('portfolios')).toBe('portfolios');
    expect(parseAdminTabParam('submissions')).toBe('submissions');
    expect(parseAdminTabParam('settings')).toBe('settings');
    expect(parseAdminTabParam(null)).toBe('generate');
    expect(parseAdminTabParam(undefined)).toBe('generate');
    expect(parseAdminTabParam('')).toBe('generate');
    expect(parseAdminTabParam('unknown')).toBe('generate');
    expect(parseAdminTabParam('PORTFOLIOS')).toBe('generate');
  });

  it('detects orphaned public prompt groups only when all children are hidden', () => {
    expect(
      isOrphanedPublicGroup({ visibility: 'public' }, [
        { is_hidden: true },
        { is_hidden: true },
      ])
    ).toBe(true);

    expect(
      isOrphanedPublicGroup({ visibility: 'public' }, [
        { is_hidden: true },
        { is_hidden: false },
      ])
    ).toBe(false);

    expect(isOrphanedPublicGroup({ visibility: 'public' }, [])).toBe(false);

    expect(
      isOrphanedPublicGroup({ visibility: 'hidden' }, [{ is_hidden: true }])
    ).toBe(false);
  });

  it('collapses AdminJobsPanel to a single-line row when there are no jobs', () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminJobsPanel, {
        jobs: [],
        jobsError: null,
        refreshingJobs: false,
        jobActionId: null,
        clearingFinishedJobs: false,
        nowTickMs: Date.now(),
        onRefresh: noop,
        onCancelJob: noop,
        onRetryJob: noop,
        onDeleteJob: noop,
        onClearFinished: noop,
        onOpenPreview: noop,
      })
    );

    expect(html).toContain('No recent generation jobs');
    expect(html).toContain('Refresh');
    expect(html).not.toContain('Active &amp; Recent Jobs');
  });

  it('shows the All models hidden warning and Hide group button for orphaned public groups', () => {
    const group = makeGroup({ visibility: 'public' });
    const portfolios = [
      makePortfolio({ id: 'pf-1', slug: 'pf-one', is_hidden: true }),
      makePortfolio({ id: 'pf-2', slug: 'pf-two', is_hidden: true }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(AdminPortfoliosTree, {
        promptGroups: [group],
        portfolios,
        togglingGroupVisibilityId: null,
        togglingPortfolioVisibilityId: null,
        savingGroupId: null,
        reassigningPortfolioId: null,
        savingRenameSlug: null,
        deletingSlug: null,
        groupManageError: null,
        visibilityNotice: null,
        renameError: null,
        deleteError: null,
        onClearErrors: vi.fn(),
        onToggleGroupVisibility: asyncNoop,
        onSaveGroupEdit: asyncTrue,
        onTogglePortfolioVisibility: asyncNoop,
        onReassignPortfolioGroup: asyncTrue,
        onRenamePortfolio: asyncTrue,
        onDeletePortfolio: asyncTrue,
      })
    );

    expect(html).toContain('All models hidden — not shown on /');
    expect(html).toContain('Hide group');
    expect(html).not.toContain('Ungrouped Portfolios');
  });
});
