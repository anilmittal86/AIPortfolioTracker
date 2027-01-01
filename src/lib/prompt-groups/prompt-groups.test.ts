import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { portfolios, promptGroups } from '@/db/schema';
import { computeBenchmarkAlphaForWindows } from '@/lib/analytics/nav';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  isProtectedAdminApiPath,
} from '@/lib/auth/admin';
import {
  formatDisplayModelName,
  getModelProviderMeta,
} from '@/lib/llm/display';
import {
  buildPromptGroupBackfillPlan,
  sha256PromptHash,
  type PortfolioForBackfill,
} from './backfill-rules';
import {
  cleanGroupDisplayTitle,
  computeGroupDateStats,
  inferUniverseLabel,
  normalizePromptForHash,
} from './helpers';
import { resolveOrCreatePromptGroupForLock } from './server';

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

import { PATCH as patchPromptGroup } from '@/app/api/admin/prompt-groups/[id]/route';
import { PATCH as patchPortfolioGroup } from '@/app/api/admin/portfolios/[id]/group/route';

describe('Prompt Groups, Model Display Normalization & Benchmark Alpha', () => {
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
    await pgliteState.db.delete(portfolios);
    await pgliteState.db.delete(promptGroups);
    process.env = { ...originalEnv, ADMIN_PASSWORD: 'test-admin-password' };
    delete process.env.ADMIN_SESSION_SECRET;
    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('normalizes prompt whitespace and casing into deterministic prompt_hash values', () => {
    const a = '  Build a   portfolio of 25\nNifty 500 stocks.  ';
    const b = 'build a portfolio of 25 nifty 500 stocks.';
    expect(normalizePromptForHash(a)).toBe(b);
    expect(sha256PromptHash(a)).toBe(sha256PromptHash(b));
    expect(sha256PromptHash(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256PromptHash(a)).not.toBe(sha256PromptHash(`${b} extra`));
  });

  it('detects mixed start dates accurately across same-date and mixed-date cohorts', () => {
    expect(
      computeGroupDateStats(['2026-12-29', '2026-12-29', '2026-12-29'])
    ).toEqual({
      hasMixedStartDates: false,
      minStartDate: '2026-12-29',
      maxStartDate: '2026-12-29',
    });

    expect(
      computeGroupDateStats(['2026-12-15', '2026-12-14', '2026-12-15'])
    ).toEqual({
      hasMixedStartDates: true,
      minStartDate: '2026-12-14',
      maxStartDate: '2026-12-15',
    });

    expect(computeGroupDateStats([])).toEqual({
      hasMixedStartDates: false,
      minStartDate: null,
      maxStartDate: null,
    });
  });

  it('computes server-side vs. Nifty 500 excess returns over exact portfolio windows and returns null when benchmark bars are missing', () => {
    const benchPrices = new Map<string, number>([
      ['2026-01-02', 20000],
      ['2026-06-30', 21000],
      ['2026-09-30', 22000],
      ['2026-12-29', 23000],
    ]);

    const computed = computeBenchmarkAlphaForWindows({
      t0Date: '2026-01-02',
      asOfDate: '2026-12-29',
      elapsedDays: 361,
      returns: { itd: 25.0, r3m: 8.0, r6m: 14.0, r1y: null },
      benchmarkPrices: benchPrices,
      maxGapDays: 5,
    });

    // ITD bench = (23000/20000 - 1) * 100 = +15.00% -> alpha = +10.00%
    expect(computed.benchmarkSinceInceptionPct).toBe(15);
    expect(computed.alphaSinceInceptionPct).toBe(10);
    // 3M target = 2026-09-30 -> bench = (23000/22000 - 1) * 100 = 4.55% -> alpha = 3.45%
    expect(computed.benchmark3mPct).toBe(4.55);
    expect(computed.alpha3mPct).toBe(3.45);
    // 6M target = 2026-07-02 -> nearest prior 2026-06-30 (2d gap <= 5d) -> 9.52% -> alpha = 4.48%
    expect(computed.benchmark6mPct).toBe(9.52);
    expect(computed.alpha6mPct).toBe(4.48);
    // 1Y elapsed < 365 -> null
    expect(computed.benchmark1yPct).toBeNull();
    expect(computed.alpha1yPct).toBeNull();

    // Missing benchmark bars -> strictly null (never approximated)
    const missingBench = computeBenchmarkAlphaForWindows({
      t0Date: '2026-01-02',
      asOfDate: '2026-12-29',
      elapsedDays: 361,
      returns: { itd: 25.0, r3m: 8.0, r6m: 14.0, r1y: null },
      benchmarkPrices: new Map<string, number>(),
    });
    expect(missingBench.alphaSinceInceptionPct).toBeNull();
    expect(missingBench.alpha3mPct).toBeNull();
    expect(missingBench.alpha6mPct).toBeNull();

    // Benchmark bar too far before t0Date (> maxGapDays) -> null
    const staleAnchor = computeBenchmarkAlphaForWindows({
      t0Date: '2026-03-01',
      asOfDate: '2026-12-29',
      elapsedDays: 303,
      returns: { itd: 5.0, r3m: 2.0, r6m: null, r1y: null },
      benchmarkPrices: new Map([
        ['2026-01-02', 20000],
        ['2026-12-29', 23000],
      ]),
      maxGapDays: 10,
    });
    expect(staleAnchor.benchmarkSinceInceptionPct).toBeNull();
    expect(staleAnchor.alphaSinceInceptionPct).toBeNull();
  });

  it('normalizes model display names cleanly without altering provider audit values', () => {
    expect(formatDisplayModelName('Chatgpt Standard Think')).toBe(
      'ChatGPT Standard Think'
    );
    expect(formatDisplayModelName('ChatGPT-Standard-Think')).toBe(
      'ChatGPT Standard Think'
    );
    expect(formatDisplayModelName('Deepseek V4.1 Flash 1214')).toBe(
      'DeepSeek V4.1 Flash 1214'
    );
    expect(formatDisplayModelName('deepseek/deepseek-v4.1-flash-1214')).toBe(
      'DeepSeek V4.1 Flash 1214'
    );
    expect(formatDisplayModelName('gemini-4-neon-High')).toBe(
      'Gemini 4 Neon High'
    );
    expect(formatDisplayModelName('amazon/ergo-1.0')).toBe('Amazon Ergo 1.0');
    expect(formatDisplayModelName('openai/gpt-6.3-astra')).toBe(
      'GPT-6.3 Astra'
    );
    expect(getModelProviderMeta('anthropic/claude-opus-5.6', 'openrouter').label).toBe(
      'Anthropic'
    );
    expect(getModelProviderMeta('amazon/ergo-1.0', 'openrouter').label).toBe(
      'Amazon'
    );
    expect(getModelProviderMeta('amazon/ergo-1.0', 'openrouter').dotClass).toContain(
      'teal'
    );
    expect(formatDisplayModelName('deepseek-v4-1214')).toBe('DeepSeek V4 1214');
    expect(inferUniverseLabel('Pick 20 Nifty Microcap 250 stocks')).toBe(
      'Nifty Microcap 250'
    );
    expect(inferUniverseLabel('Select 10 Nifty Next 50 leaders')).toBe(
      'Nifty Next 50'
    );
  });

  it('plans deterministic legacy cohort backfill and strips vendor/age/date noise from titles', () => {
    expect(
      cleanGroupDisplayTitle(
        'Select 20 Nifty Smallcap 250 - Claude Sonnet',
        'Select 20 Nifty Smallcap 250'
      )
    ).toBe('Select 20 Nifty Smallcap 250');
    expect(
      cleanGroupDisplayTitle('Nifty 500 High-Momentum Leaders (Dec 2026)')
    ).toBe('Nifty 500 High-Momentum Leaders');
    expect(
      cleanGroupDisplayTitle('Core-Growth Portfolio (Age 40)')
    ).toBe('Core-Growth Portfolio');
    expect(
      cleanGroupDisplayTitle(
        'Eliminate Bad Small Companies from Nifty 250 Universe',
        'nifty smallcase 250'
      )
    ).toBe('Eliminate Bad Small Companies from Nifty Smallcap 250 Universe');

    const baseRows: PortfolioForBackfill[] = [
      {
        id: '1',
        slug: 'smallcap-gemini',
        title: 'Select 20 Nifty Smallcap 250 - Gemini Neon',
        prompt_text:
          'Select 20 Nifty Smallcap 250 Indian companies with low debt-to-equity, high earnings growth, positive operating cash flows, and high profitability.',
        prompt_group_id: null,
        model_id: 'gemini-4-neon-high',
        t0_price_date: '2026-12-14',
        created_at: new Date('2026-12-14T15:00:00Z'),
        stock_count: 20,
      },
      {
        id: '2',
        slug: 'smallcap-claude',
        title: 'Select 20 Nifty Smallcap 250 - Claude Sonnet',
        prompt_text:
          'Select 20 Nifty Smallcap 250 Indian companies with low debt-to-equity, high earnings growth, positive operating cash flows, and high profitability.',
        prompt_group_id: null,
        model_id: 'Claude-5.5-Sonnet-Extra',
        t0_price_date: '2026-12-15',
        created_at: new Date('2026-12-15T09:00:00Z'),
        stock_count: 20,
      },
      {
        id: '3',
        slug: 'forensic-gemini',
        title: 'Nifty 500 Forensic Accounting Red Flags & Bearish Watchlist',
        prompt_text:
          'Find 20 companies in nifty 500 who books are mostly likely rigged and will not do good in next 2-3 years.',
        prompt_group_id: null,
        model_id: 'gemini-4-carbon',
        t0_price_date: '2026-12-16',
        created_at: new Date('2026-12-16T10:00:00Z'),
        stock_count: 20,
      },
    ];

    const plan = buildPromptGroupBackfillPlan(baseRows);
    expect(plan).toHaveLength(2);
    expect(plan[0].slug).toBe('nifty-smallcap-250-low-debt-growth-20');
    expect(plan[0].portfolios).toHaveLength(2);
    expect(plan[1].slug).toBe('nifty-500-forensic-red-flags-20');
    expect(plan[1].polarity).toBe('bearish_watchlist');
  });

  it('rejects unauthenticated PATCH calls (401) and supports authenticated group edit and portfolio reassignment without mutating prompt_text', async () => {
    const fakeId = '11111111-1111-4111-8111-111111111111';
    expect(
      isProtectedAdminApiPath(`/api/admin/prompt-groups/${fakeId}`, 'PATCH')
    ).toBe(true);
    expect(
      isProtectedAdminApiPath(`/api/admin/portfolios/${fakeId}/group`, 'PATCH')
    ).toBe(true);

    const unauthGroupRes = await patchPromptGroup(
      new NextRequest(`http://localhost:3000/api/admin/prompt-groups/${fakeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_title: 'Updated' }),
      }),
      { params: Promise.resolve({ id: fakeId }) }
    );
    expect(unauthGroupRes.status).toBe(401);

    const unauthAssignRes = await patchPortfolioGroup(
      new NextRequest(
        `http://localhost:3000/api/admin/portfolios/${fakeId}/group`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt_group_id: null }),
        }
      ),
      { params: Promise.resolve({ id: fakeId }) }
    );
    expect(unauthAssignRes.status).toBe(401);

    // Seed two groups and a portfolio via Drizzle
    const groupAId = await resolveOrCreatePromptGroupForLock(pgliteState.db, {
      prompt_text: 'Select 15 quality large-cap NSE stocks.',
      portfolio_title: 'Quality Large Cap',
      holdings_count: 15,
    });
    const groupBId = await resolveOrCreatePromptGroupForLock(pgliteState.db, {
      prompt_text: 'Find 20 forensic red flag NSE stocks.',
      portfolio_title: 'Red Flags',
      holdings_count: 20,
      new_group: {
        display_title: 'Forensic Watchlist',
        universe_label: 'Nifty 500',
        polarity: 'bearish_watchlist',
      },
    });
    const [createdPortfolio] = await pgliteState.db
      .insert(portfolios)
      .values({
        slug: 'quality-test-portfolio',
        title: 'Quality Test Portfolio',
        prompt_text: 'Select 15 quality large-cap NSE stocks.',
        prompt_group_id: groupAId,
        model_id: 'gemini-4-neon',
        model_provider: 'google',
        generation_mode: 'manual_import',
        t0_price_date: '2026-12-20',
      })
      .returning();

    // Update groupA display title & universe
    const editRes = await patchPromptGroup(
      new NextRequest(
        `http://localhost:3000/api/admin/prompt-groups/${groupAId}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: adminCookie,
          },
          body: JSON.stringify({
            display_title: 'Nifty 100 Quality Leaders',
            universe_label: 'Nifty 100',
            polarity: 'long',
          }),
        }
      ),
      { params: Promise.resolve({ id: groupAId }) }
    );
    expect(editRes.status).toBe(200);
    const editBody = (await editRes.json()) as {
      prompt_group: { display_title: string; universe_label: string };
    };
    expect(editBody.prompt_group.display_title).toBe(
      'Nifty 100 Quality Leaders'
    );
    expect(editBody.prompt_group.universe_label).toBe('Nifty 100');

    // Reassign portfolio to groupB; verify prompt_text and model_id are untouched
    const assignRes = await patchPortfolioGroup(
      new NextRequest(
        `http://localhost:3000/api/admin/portfolios/${createdPortfolio.id}/group`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: adminCookie,
          },
          body: JSON.stringify({ prompt_group_id: groupBId }),
        }
      ),
      { params: Promise.resolve({ id: createdPortfolio.id }) }
    );
    expect(assignRes.status).toBe(200);

    const [afterRow] = await pgliteState.db
      .select()
      .from(portfolios)
      .where(eq(portfolios.id, createdPortfolio.id));
    expect(afterRow.prompt_group_id).toBe(groupBId);
    expect(afterRow.prompt_text).toBe('Select 15 quality large-cap NSE stocks.');
    expect(afterRow.model_id).toBe('gemini-4-neon');
  });

  it('allows platform and multiple distinct users to lock identical prompts without prompt_hash collision', async () => {
    const sharedPrompt = 'Build a 20-stock momentum portfolio from the S&P 500.';
    const userA = '11111111-1111-4111-8111-111111111111';
    const userB = '22222222-2222-4222-8222-222222222222';

    const platformGroupId = await resolveOrCreatePromptGroupForLock(
      pgliteState.db,
      {
        prompt_text: sharedPrompt,
        portfolio_title: 'Platform Momentum',
        holdings_count: 20,
        market: 'US',
        owner_user_id: null,
      }
    );
    const userAGroupId = await resolveOrCreatePromptGroupForLock(
      pgliteState.db,
      {
        prompt_text: sharedPrompt,
        portfolio_title: 'User A Momentum',
        holdings_count: 20,
        market: 'US',
        owner_user_id: userA,
      }
    );
    const userAGroupIdAgain = await resolveOrCreatePromptGroupForLock(
      pgliteState.db,
      {
        prompt_text: sharedPrompt,
        portfolio_title: 'User A Momentum Repeat',
        holdings_count: 20,
        market: 'US',
        owner_user_id: userA,
      }
    );
    const userBGroupId = await resolveOrCreatePromptGroupForLock(
      pgliteState.db,
      {
        prompt_text: sharedPrompt,
        portfolio_title: 'User B Momentum',
        holdings_count: 20,
        market: 'US',
        owner_user_id: userB,
      }
    );

    expect(platformGroupId).not.toBe(userAGroupId);
    expect(userAGroupId).not.toBe(userBGroupId);
    expect(userAGroupIdAgain).toBe(userAGroupId);

    const [userAGroupRow] = await pgliteState.db
      .select()
      .from(promptGroups)
      .where(eq(promptGroups.id, userAGroupId));
    expect(userAGroupRow.visibility).toBe('hidden');
    expect(userAGroupRow.publish_status).toBe('private');
    expect(userAGroupRow.owner_user_id).toBe(userA);
  });
});
