import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
} from '@/db/schema';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  isProtectedAdminApiPath,
} from '@/lib/auth/admin';
import { getPortfolioDetail, listPortfoliosSummary } from './service';
import {
  isPubliclyVisibleGroup,
  isPubliclyVisiblePortfolio,
} from './visibility';
import { resolveOrCreatePromptGroupForLock } from '@/lib/prompt-groups/server';

const pgliteState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

vi.mock('@/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db')>();
  return {
    ...actual,
    getDb: () => pgliteState.db,
  };
});

import { PATCH as patchPortfolioVisibility } from '@/app/api/admin/portfolios/[id]/visibility/route';
import { PATCH as patchPromptGroup } from '@/app/api/admin/prompt-groups/[id]/route';
import { GET as getPortfolioBySlugApi } from '@/app/api/portfolios/[slug]/route';
import { GET as exportPortfolioApi } from '@/app/api/portfolios/[slug]/export/route';

describe('Prompt Group & Portfolio Visibility Controls', () => {
  const originalEnv = { ...process.env };
  let client: PGlite;
  let adminCookie = '';

  beforeAll(async () => {
    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    pgliteState.db = drizzle(client, { schema });
  }, 30_000);

  beforeEach(async () => {
    await pgliteState.db.delete(portfolioNavHistory);
    await pgliteState.db.delete(portfolioHoldings);
    await pgliteState.db.delete(portfolios);
    await pgliteState.db.delete(promptGroups);
    await pgliteState.db.delete(dailyPrices);

    process.env = { ...originalEnv, ADMIN_PASSWORD: 'test-admin-password' };
    delete process.env.ADMIN_SESSION_SECRET;
    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('evaluates canonical visibility predicates strictly', () => {
    expect(isPubliclyVisibleGroup({ visibility: 'public' })).toBe(true);
    expect(isPubliclyVisibleGroup({ visibility: 'hidden' })).toBe(false);
    expect(isPubliclyVisibleGroup(null)).toBe(false);

    expect(
      isPubliclyVisiblePortfolio({ is_hidden: false }, { visibility: 'public' })
    ).toBe(true);
    expect(
      isPubliclyVisiblePortfolio({ is_hidden: true }, { visibility: 'public' })
    ).toBe(false);
    expect(
      isPubliclyVisiblePortfolio({ is_hidden: false }, { visibility: 'hidden' })
    ).toBe(false);
    expect(
      isPubliclyVisiblePortfolio({ isHidden: true }, { visibility: 'hidden' })
    ).toBe(false);
  });

  it('hides hidden groups, individual hidden overrides, and empty parent groups from public summary and filters', async () => {
    await pgliteState.db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: '2026-12-20', adj_close: '24000.0000' },
      { yf_ticker: 'TCS.NS', trade_date: '2026-12-20', adj_close: '4000.0000' },
    ]);

    const [pubGroup, hiddenGroup, allHiddenChildrenGroup] = await pgliteState.db
      .insert(promptGroups)
      .values([
        {
          slug: 'public-nifty-500',
          display_title: 'Nifty 500 · Public Test',
          canonical_prompt: 'Public test prompt.',
          prompt_hash: 'hash-pub',
          universe_label: 'Nifty 500',
          polarity: 'long',
          visibility: 'public',
        },
        {
          slug: 'hidden-microcap',
          display_title: 'Nifty Microcap 250 · Staged',
          canonical_prompt: 'Hidden staged prompt.',
          prompt_hash: 'hash-hidden',
          universe_label: 'Nifty Microcap 250',
          polarity: 'long',
          visibility: 'hidden',
        },
        {
          slug: 'public-empty-children',
          display_title: 'Multi-Cap · All Hidden Override',
          canonical_prompt: 'All children hidden prompt.',
          prompt_hash: 'hash-empty-children',
          universe_label: 'Multi-Cap',
          polarity: 'long',
          visibility: 'public',
        },
      ])
      .returning();

    const insertedPortfolios = await pgliteState.db
      .insert(portfolios)
      .values([
        {
          slug: 'pub-gemini',
          title: 'Public Gemini',
          prompt_text: 'Public test prompt.',
          prompt_group_id: pubGroup.id,
          model_id: 'gemini-4-neon',
          model_provider: 'google',
          generation_mode: 'manual_import',
          t0_price_date: '2026-12-20',
          is_hidden: false,
        },
        {
          slug: 'pub-grok-hidden-override',
          title: 'Hidden Override Grok',
          prompt_text: 'Public test prompt.',
          prompt_group_id: pubGroup.id,
          model_id: 'x-ai/grok-4.7',
          model_provider: 'openrouter',
          generation_mode: 'manual_import',
          t0_price_date: '2026-12-20',
          is_hidden: true,
        },
        {
          slug: 'staged-kimi-hidden-group',
          title: 'Staged Kimi',
          prompt_text: 'Hidden staged prompt.',
          prompt_group_id: hiddenGroup.id,
          model_id: 'moonshotai/kimi-k3.1-pro',
          model_provider: 'openrouter',
          generation_mode: 'manual_import',
          t0_price_date: '2026-12-20',
          is_hidden: false,
        },
        {
          slug: 'empty-parent-child-hidden',
          title: 'Hidden Child Only',
          prompt_text: 'All children hidden prompt.',
          prompt_group_id: allHiddenChildrenGroup.id,
          model_id: 'qwen/qwen4-max',
          model_provider: 'openrouter',
          generation_mode: 'manual_import',
          t0_price_date: '2026-12-20',
          is_hidden: true,
        },
      ])
      .returning();

    for (const p of insertedPortfolios) {
      await pgliteState.db.insert(portfolioHoldings).values({
        portfolio_id: p.id,
        symbol: 'TCS',
        yf_ticker: 'TCS.NS',
        company_name: 'TCS',
        weight_pct: '100.0000',
        entry_price: '4000.0000',
        units: '250.000000',
        rationale: 'Core holding.',
      });
      await pgliteState.db.insert(portfolioNavHistory).values({
        portfolio_id: p.id,
        trade_date: '2026-12-20',
        nav: '100.0000',
        benchmark_nav: '100.0000',
      });
    }

    const summary = await listPortfoliosSummary(pgliteState.db);
    // Only pub-gemini inside pubGroup should appear; empty parent group omitted
    expect(summary.prompt_groups).toHaveLength(1);
    expect(summary.prompt_groups[0].slug).toBe('public-nifty-500');
    expect(summary.prompt_groups[0].portfolios).toHaveLength(1);
    expect(summary.prompt_groups[0].portfolios[0].slug).toBe('pub-gemini');
    // Filter options MUST NOT leak hidden models or hidden universes
    expect(summary.available_universes).toEqual(['Nifty 500']);
    expect(summary.available_models).toEqual(['gemini-4-neon']);
    expect(summary.available_model_options.map((m) => m.label)).toEqual([
      'Gemini 4 Neon',
    ]);

    // Public detail hides hidden group & hidden override (returns null -> 404)
    expect(await getPortfolioDetail(pgliteState.db, 'staged-kimi-hidden-group')).toBeNull();
    expect(await getPortfolioDetail(pgliteState.db, 'pub-grok-hidden-override')).toBeNull();

    // Public detail on visible portfolio excludes hidden sibling peer
    const publicDetail = await getPortfolioDetail(pgliteState.db, 'pub-gemini');
    expect(publicDetail?.is_hidden_view).toBe(false);
    expect(publicDetail?.prompt_group?.peers).toHaveLength(1);
    expect(publicDetail?.prompt_group?.peers[0].slug).toBe('pub-gemini');

    // Admin detail reveals hidden portfolio with banner flag & hidden sibling tagged
    const adminHiddenDetail = await getPortfolioDetail(
      pgliteState.db,
      'staged-kimi-hidden-group',
      { includeHidden: true }
    );
    expect(adminHiddenDetail?.is_hidden_view).toBe(true);

    const adminPubDetail = await getPortfolioDetail(pgliteState.db, 'pub-gemini', {
      includeHidden: true,
    });
    expect(adminPubDetail?.is_hidden_view).toBe(false);
    expect(adminPubDetail?.prompt_group?.peers).toHaveLength(2);
    expect(
      adminPubDetail?.prompt_group?.peers.find(
        (peer) => peer.slug === 'pub-grok-hidden-override'
      )?.is_hidden
    ).toBe(true);

    // Public API routes return 404 unauthenticated and 200 with admin cookie
    const unauthApi = await getPortfolioBySlugApi(
      new NextRequest('http://localhost:3000/api/portfolios/staged-kimi-hidden-group'),
      { params: Promise.resolve({ slug: 'staged-kimi-hidden-group' }) }
    );
    expect(unauthApi.status).toBe(404);

    const adminApi = await getPortfolioBySlugApi(
      new NextRequest('http://localhost:3000/api/portfolios/staged-kimi-hidden-group', {
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ slug: 'staged-kimi-hidden-group' }) }
    );
    expect(adminApi.status).toBe(200);

    const unauthExport = await exportPortfolioApi(
      new NextRequest(
        'http://localhost:3000/api/portfolios/staged-kimi-hidden-group/export'
      ),
      { params: Promise.resolve({ slug: 'staged-kimi-hidden-group' }) }
    );
    expect(unauthExport.status).toBe(404);

    const adminExport = await exportPortfolioApi(
      new NextRequest(
        'http://localhost:3000/api/portfolios/staged-kimi-hidden-group/export',
        { headers: { cookie: adminCookie } }
      ),
      { params: Promise.resolve({ slug: 'staged-kimi-hidden-group' }) }
    );
    expect(adminExport.status).toBe(200);
  });

  it('defaults newly created lock groups to hidden while preserving existing group visibility and enforcing 401 on admin visibility endpoints', async () => {
    const fakeId = '11111111-1111-4111-8111-111111111111';
    expect(
      isProtectedAdminApiPath(`/api/admin/portfolios/${fakeId}/visibility`, 'PATCH')
    ).toBe(true);

    expect(
      (
        await patchPromptGroup(
          new NextRequest(`http://localhost:3000/api/admin/prompt-groups/${fakeId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ visibility: 'hidden' }),
          }),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);

    expect(
      (
        await patchPortfolioVisibility(
          new NextRequest(
            `http://localhost:3000/api/admin/portfolios/${fakeId}/visibility`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ is_hidden: true }),
            }
          ),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);

    // Newly created group defaults to 'hidden'
    const newGroupId = await resolveOrCreatePromptGroupForLock(pgliteState.db, {
      prompt_text: 'Select 10 staged midcap quality stocks.',
      portfolio_title: 'Staged Midcap',
      holdings_count: 10,
    });
    const [createdGroup] = await pgliteState.db
      .select()
      .from(promptGroups);
    expect(createdGroup.id).toBe(newGroupId);
    expect(createdGroup.visibility).toBe('hidden');

    // Admin toggles group to 'public'
    const pubRes = await patchPromptGroup(
      new NextRequest(
        `http://localhost:3000/api/admin/prompt-groups/${newGroupId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie: adminCookie },
          body: JSON.stringify({ visibility: 'public' }),
        }
      ),
      { params: Promise.resolve({ id: newGroupId }) }
    );
    expect(pubRes.status).toBe(200);
    expect(((await pubRes.json()) as { prompt_group: { visibility: string } }).prompt_group.visibility).toBe('public');

    // Re-attaching with same prompt preserves 'public' visibility
    const attachedId = await resolveOrCreatePromptGroupForLock(pgliteState.db, {
      prompt_text: 'Select 10 staged midcap quality stocks.',
      portfolio_title: 'Staged Midcap Model 2',
      holdings_count: 10,
      new_group: {
        display_title: 'Should Not Overwrite',
        initialVisibility: 'hidden',
      },
    });
    expect(attachedId).toBe(newGroupId);
    const [afterAttach] = await pgliteState.db.select().from(promptGroups);
    expect(afterAttach.visibility).toBe('public');

    // Toggle individual portfolio is_hidden via admin endpoint
    const [portfolioRow] = await pgliteState.db
      .insert(portfolios)
      .values({
        slug: 'toggle-vis-portfolio',
        title: 'Toggle Vis',
        prompt_text: 'Select 10 staged midcap quality stocks.',
        prompt_group_id: newGroupId,
        model_id: 'gemini-4-neon',
        model_provider: 'google',
        generation_mode: 'manual_import',
        t0_price_date: '2026-12-20',
      })
      .returning();

    const hideRes = await patchPortfolioVisibility(
      new NextRequest(
        `http://localhost:3000/api/admin/portfolios/${portfolioRow.id}/visibility`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie: adminCookie },
          body: JSON.stringify({ is_hidden: true }),
        }
      ),
      { params: Promise.resolve({ id: portfolioRow.id }) }
    );
    expect(hideRes.status).toBe(200);
    expect(
      ((await hideRes.json()) as { portfolio: { is_hidden: boolean } }).portfolio
        .is_hidden
    ).toBe(true);
  });

  it('requires BOTH visibility=public AND publish_status=approved for user-owned groups while preserving platform groups', () => {
    const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    // Platform-owned groups keep legacy behavior regardless of publish_status
    expect(
      isPubliclyVisibleGroup({
        visibility: 'public',
        owner_user_id: null,
        publish_status: 'private',
      })
    ).toBe(true);
    expect(
      isPubliclyVisibleGroup({
        visibility: 'hidden',
        owner_user_id: null,
        publish_status: 'approved',
      })
    ).toBe(false);

    // User-owned groups stay hidden unless BOTH public AND approved
    expect(
      isPubliclyVisibleGroup({
        visibility: 'public',
        owner_user_id: ownerId,
        publish_status: 'private',
      })
    ).toBe(false);
    expect(
      isPubliclyVisibleGroup({
        visibility: 'public',
        owner_user_id: ownerId,
        publish_status: 'pending_review',
      })
    ).toBe(false);
    expect(
      isPubliclyVisibleGroup({
        visibility: 'public',
        owner_user_id: ownerId,
        publish_status: 'rejected',
      })
    ).toBe(false);
    expect(
      isPubliclyVisibleGroup({
        visibility: 'hidden',
        owner_user_id: ownerId,
        publish_status: 'approved',
      })
    ).toBe(false);
    expect(
      isPubliclyVisibleGroup({
        visibility: 'public',
        owner_user_id: ownerId,
        publish_status: 'approved',
      })
    ).toBe(true);
  });
});
