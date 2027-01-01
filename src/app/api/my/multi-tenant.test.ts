import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  generationJobs,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
  userApiKeys,
} from '@/db/schema';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  isProtectedAdminApiPath,
} from '@/lib/auth/admin';
import { saveUserOpenRouterKey } from '@/lib/byok/openrouter';
import {
  getPortfolioDetail,
  listPortfoliosSummary,
} from '@/lib/portfolios/service';

const authMockState = vi.hoisted(() => ({
  user: null as null | {
    id: string;
    email: string;
    name: string | null;
    image: string | null;
  },
}));

const pgliteState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

const workerMockState = vi.hoisted(() => ({
  dispatched: [] as Array<{ jobId: string; mode: string }>,
}));

vi.mock('@/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db')>();
  return {
    ...actual,
    getDb: () => pgliteState.db,
  };
});

vi.mock('@/lib/auth/user', () => ({
  isConsumerAuthConfigured: () => true,
  getAuthenticatedUser: async () => authMockState.user,
  requireUserApiAuth: async () => {
    if (!authMockState.user) {
      const { NextResponse } = await import('next/server');
      return {
        errorResponse: NextResponse.json(
          { error: 'Authentication required' },
          { status: 401, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }
    return { user: authMockState.user };
  },
}));

vi.mock('@/lib/jobs/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/jobs/service')>();
  return {
    ...actual,
    dispatchJobToNeonWorker: async (jobId: string, mode = 'start') => {
      workerMockState.dispatched.push({ jobId, mode });
      return { ok: true as const };
    },
  };
});

vi.mock('@/lib/market-data/metadata', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/market-data/metadata')>();
  return {
    ...actual,
    syncTickerMetadata: async () => ({
      updated: 0,
      skipped: 0,
      failed: 0,
    }),
  };
});

import { GET as getAdminApprovals } from '@/app/api/admin/community-approvals/route';
import { PATCH as patchAdminApproval } from '@/app/api/admin/community-approvals/[id]/route';
import { GET as getMyModels } from '@/app/api/my/models/route';
import { GET as getMyJobs, POST as postMyJobs } from '@/app/api/my/jobs/route';
import { DELETE as deleteMyJob } from '@/app/api/my/jobs/[id]/route';
import { POST as cancelMyJob } from '@/app/api/my/jobs/[id]/cancel/route';
import { POST as retryMyJob } from '@/app/api/my/jobs/[id]/retry/route';
import { POST as lockMyPortfolio } from '@/app/api/my/portfolios/lock/route';
import {
  DELETE as deleteMyPortfolio,
  PATCH as patchMyPortfolio,
} from '@/app/api/my/portfolios/[slug]/route';
import {
  DELETE as withdrawMyGroup,
  POST as submitMyGroup,
} from '@/app/api/my/prompt-groups/[id]/submit-public/route';
import { GET as getPublicPortfolioApi } from '@/app/api/portfolios/[slug]/route';

const USER_A = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'alice@example.com',
  name: 'Alice Tester',
  image: null,
};

const USER_B = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'bob@example.com',
  name: 'Bob Tester',
  image: null,
};

const SAMPLE_KEY = 'sk-or-v1-1234567890abcdef1234567890abcdef';

describe('Phase 2 multi-tenant isolation, BYOK billing boundary & community approvals', () => {
  const originalEnv = { ...process.env };
  let client: PGlite;
  let adminCookie = '';
  const todayIso = new Date().toISOString().slice(0, 10);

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
    await pgliteState.db.delete(generationJobs);
    await pgliteState.db.delete(promptGroups);
    await pgliteState.db.delete(userApiKeys);
    await pgliteState.db.delete(dailyPrices);

    process.env = {
      ...originalEnv,
      ADMIN_PASSWORD: 'test-admin-password',
      BYOK_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    };
    delete process.env.ADMIN_SESSION_SECRET;
    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
    workerMockState.dispatched = [];
    authMockState.user = null;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('returns only OpenRouter models on GET /api/my/models including google/* routes', async () => {
    authMockState.user = USER_A;
    const res = await getMyModels(
      new NextRequest('http://localhost:3000/api/my/models')
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as {
      provider: string;
      models: Array<{ id: string; provider: string }>;
    };
    expect(body.provider).toBe('openrouter');
    expect(body.models.length).toBeGreaterThan(0);
    expect(body.models.every((m) => m.provider === 'openrouter')).toBe(true);
    expect(body.models.some((m) => m.id === 'google/gemini-4-neon')).toBe(true);
  });

  it('enforces 402 BYOK_REQUIRED, strict OpenRouter provider/billing forcing, and 429 concurrency limit on /api/my/jobs', async () => {
    authMockState.user = USER_A;

    // 1. No BYOK key -> 402 BYOK_REQUIRED
    const noKeyRes = await postMyJobs(
      new NextRequest('http://localhost:3000/api/my/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: 'Select 10 quality Nifty 500 compounders.',
          models: ['anthropic/claude-opus-5.6'],
        }),
      })
    );
    expect(noKeyRes.status).toBe(402);
    expect(await noKeyRes.json()).toMatchObject({ code: 'BYOK_REQUIRED' });

    // Save User A's key
    await saveUserOpenRouterKey(pgliteState.db, USER_A.id, SAMPLE_KEY, {
      label: 'Alice OR',
      limitRemaining: 50,
    });

    // 2. Non-OpenRouter model slug -> 400
    const badModelRes = await postMyJobs(
      new NextRequest('http://localhost:3000/api/my/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: 'Select 10 quality Nifty 500 compounders.',
          models: ['gemini-4-neon'],
        }),
      })
    );
    expect(badModelRes.status).toBe(400);

    // 3. Valid run forces provider=openrouter, billing_source=byok, owner_user_id=USER_A.id
    const okRes = await postMyJobs(
      new NextRequest('http://localhost:3000/api/my/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: 'Select 10 quality Nifty 500 compounders.',
          models: [
            'anthropic/claude-opus-5.6',
            'openai/gpt-6.3-astra',
            'google/gemini-4-neon',
            'x-ai/grok-4.7',
          ],
          market: 'IN',
        }),
      })
    );
    expect(okRes.status).toBe(202);
    const createdBody = (await okRes.json()) as {
      jobs: Array<{
        id: string;
        owner_user_id: string;
        provider: string;
        billing_source: string;
      }>;
    };
    expect(createdBody.jobs).toHaveLength(4);
    for (const j of createdBody.jobs) {
      expect(j.owner_user_id).toBe(USER_A.id);
      expect(j.provider).toBe('openrouter');
      expect(j.billing_source).toBe('byok');
    }

    // 4. Fifth active job -> 429 CONCURRENCY_LIMIT
    const capRes = await postMyJobs(
      new NextRequest('http://localhost:3000/api/my/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: 'Select 10 US large-cap software stocks.',
          models: ['qwen/qwen4-max'],
          market: 'US',
        }),
      })
    );
    expect(capRes.status).toBe(429);
    expect(await capRes.json()).toMatchObject({ code: 'CONCURRENCY_LIMIT' });

    // User B cannot see User A's jobs
    authMockState.user = USER_B;
    const bobList = await getMyJobs(
      new NextRequest('http://localhost:3000/api/my/jobs')
    );
    expect(bobList.status).toBe(200);
    expect(((await bobList.json()) as { jobs: unknown[] }).jobs).toHaveLength(0);
  });

  it('prevents cross-tenant access (404) on cancel, retry, delete, lock, rename, delete portfolio, and submit-public', async () => {
    await saveUserOpenRouterKey(pgliteState.db, USER_A.id, SAMPLE_KEY, {
      label: 'Alice',
      limitRemaining: 20,
    });
    await saveUserOpenRouterKey(pgliteState.db, USER_B.id, SAMPLE_KEY, {
      label: 'Bob',
      limitRemaining: 20,
    });

    await pgliteState.db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: todayIso, adj_close: '24000.0000' },
      { yf_ticker: 'TCS.NS', trade_date: todayIso, adj_close: '4000.0000' },
    ]);

    const [aliceJob] = await pgliteState.db
      .insert(generationJobs)
      .values({
        owner_user_id: USER_A.id,
        billing_source: 'byok',
        market: 'IN',
        prompt_text: 'Select 1 top Nifty 500 stock.',
        model_id: 'anthropic/claude-opus-5.6',
        provider: 'openrouter',
        api_model: 'anthropic/claude-opus-5.6',
        status: 'completed',
      })
      .returning();

    const [aliceFailedJob] = await pgliteState.db
      .insert(generationJobs)
      .values({
        owner_user_id: USER_A.id,
        billing_source: 'byok',
        market: 'IN',
        prompt_text: 'Retryable failed prompt.',
        model_id: 'anthropic/claude-opus-5.6',
        provider: 'openrouter',
        api_model: 'anthropic/claude-opus-5.6',
        status: 'failed',
      })
      .returning();

    // User A locks her completed job
    authMockState.user = USER_A;
    const lockRes = await lockMyPortfolio(
      new NextRequest('http://localhost:3000/api/my/portfolios/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generation_job_id: aliceJob.id,
          title: 'Alice Private Basket',
          t0_price_date: todayIso,
          benchmark_symbol: '^CRSLDX',
          holdings: [
            {
              symbol: 'TCS',
              yf_ticker: 'TCS.NS',
              company_name: 'TCS',
              weight_pct: 100,
              rationale: 'Leader',
            },
          ],
        }),
      })
    );
    expect(lockRes.status).toBe(201);
    const { portfolio: aliceLocked } = (await lockRes.json()) as {
      portfolio: { id: string; slug: string; prompt_group_id: string };
    };

    // Double-locking the same generation_job_id returns 409
    const doubleLockRes = await lockMyPortfolio(
      new NextRequest('http://localhost:3000/api/my/portfolios/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generation_job_id: aliceJob.id,
          title: 'Alice Duplicate Lock',
          t0_price_date: todayIso,
          benchmark_symbol: '^CRSLDX',
          holdings: [
            {
              symbol: 'TCS',
              yf_ticker: 'TCS.NS',
              company_name: 'TCS',
              weight_pct: 100,
              rationale: 'Leader',
            },
          ],
        }),
      })
    );
    expect(doubleLockRes.status).toBe(409);

    // Switch to User B: every operation on User A's resources MUST return 404
    authMockState.user = USER_B;

    expect(
      (
        await cancelMyJob(
          new NextRequest(
            `http://localhost:3000/api/my/jobs/${aliceJob.id}/cancel`,
            { method: 'POST' }
          ),
          { params: Promise.resolve({ id: aliceJob.id }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await retryMyJob(
          new NextRequest(
            `http://localhost:3000/api/my/jobs/${aliceFailedJob.id}/retry`,
            { method: 'POST' }
          ),
          { params: Promise.resolve({ id: aliceFailedJob.id }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await deleteMyJob(
          new NextRequest(`http://localhost:3000/api/my/jobs/${aliceFailedJob.id}`, {
            method: 'DELETE',
          }),
          { params: Promise.resolve({ id: aliceFailedJob.id }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await lockMyPortfolio(
          new NextRequest('http://localhost:3000/api/my/portfolios/lock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              generation_job_id: aliceJob.id,
              title: 'Bob Steal',
              holdings: [
                { symbol: 'TCS', weight_pct: 100, rationale: 'Steal' },
              ],
            }),
          })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await patchMyPortfolio(
          new NextRequest(
            `http://localhost:3000/api/my/portfolios/${aliceLocked.slug}`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title: 'Hacked' }),
            }
          ),
          { params: Promise.resolve({ slug: aliceLocked.slug }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await deleteMyPortfolio(
          new NextRequest(
            `http://localhost:3000/api/my/portfolios/${aliceLocked.slug}`,
            { method: 'DELETE' }
          ),
          { params: Promise.resolve({ slug: aliceLocked.slug }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await submitMyGroup(
          new NextRequest(
            `http://localhost:3000/api/my/prompt-groups/${aliceLocked.prompt_group_id}/submit-public`,
            { method: 'POST' }
          ),
          { params: Promise.resolve({ id: aliceLocked.prompt_group_id }) }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await withdrawMyGroup(
          new NextRequest(
            `http://localhost:3000/api/my/prompt-groups/${aliceLocked.prompt_group_id}/submit-public`,
            { method: 'DELETE' }
          ),
          { params: Promise.resolve({ id: aliceLocked.prompt_group_id }) }
        )
      ).status
    ).toBe(404);

    // Retry returns 402 if owner disconnects OpenRouter key
    await pgliteState.db
      .delete(userApiKeys)
      .where(eq(userApiKeys.user_id, USER_A.id));
    authMockState.user = USER_A;
    const retryNoKey = await retryMyJob(
      new NextRequest(
        `http://localhost:3000/api/my/jobs/${aliceFailedJob.id}/retry`,
        { method: 'POST' }
      ),
      { params: Promise.resolve({ id: aliceFailedJob.id }) }
    );
    expect(retryNoKey.status).toBe(402);
    expect(await retryNoKey.json()).toMatchObject({ code: 'BYOK_REQUIRED' });
  });

  it('enforces Owner vs Public vs Admin visibility and full community approval / revoke lifecycle', async () => {
    expect(isProtectedAdminApiPath('/api/admin/community-approvals', 'GET')).toBe(
      true
    );
    expect(
      isProtectedAdminApiPath(
        '/api/admin/community-approvals/11111111-1111-4111-8111-111111111111',
        'PATCH'
      )
    ).toBe(true);

    // Unauthenticated admin approval endpoints -> 401
    expect(
      (
        await getAdminApprovals(
          new NextRequest('http://localhost:3000/api/admin/community-approvals')
        )
      ).status
    ).toBe(401);

    await pgliteState.db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: todayIso, adj_close: '24000.0000' },
      { yf_ticker: 'TCS.NS', trade_date: todayIso, adj_close: '4000.0000' },
    ]);

    const [group] = await pgliteState.db
      .insert(promptGroups)
      .values({
        slug: 'alice-community-run',
        display_title: 'Nifty 500 · Alice Quality',
        canonical_prompt: 'Select 1 quality Nifty 500 company.',
        prompt_hash: 'hash-alice-community',
        owner_user_id: USER_A.id,
        universe_label: 'Nifty 500',
        market: 'IN',
        visibility: 'hidden',
        publish_status: 'private',
      })
      .returning();

    const [portfolioRow] = await pgliteState.db
      .insert(portfolios)
      .values({
        slug: 'alice-quality-claude',
        title: 'Alice Quality Claude',
        prompt_text: 'Select 1 quality Nifty 500 company.',
        prompt_group_id: group.id,
        owner_user_id: USER_A.id,
        billing_source: 'byok',
        model_id: 'anthropic/claude-opus-5.6',
        model_provider: 'openrouter',
        generation_mode: 'api_web_search',
        market: 'IN',
        t0_price_date: todayIso,
      })
      .returning();

    await pgliteState.db.insert(portfolioHoldings).values({
      portfolio_id: portfolioRow.id,
      symbol: 'TCS',
      yf_ticker: 'TCS.NS',
      company_name: 'TCS',
      weight_pct: '100.0000',
      entry_price: '4000.0000',
      units: '250.000000',
      rationale: 'Leader',
    });
    await pgliteState.db.insert(portfolioNavHistory).values({
      portfolio_id: portfolioRow.id,
      trade_date: todayIso,
      nav: '100.0000',
      benchmark_nav: '100.0000',
    });

    // Private: null for anonymous & Bob; visible to Alice (is_owner=true) & Admin
    expect(
      await getPortfolioDetail(pgliteState.db, portfolioRow.slug)
    ).toBeNull();
    expect(
      await getPortfolioDetail(pgliteState.db, portfolioRow.slug, {
        viewerUserId: USER_B.id,
      })
    ).toBeNull();
    const ownerView = await getPortfolioDetail(
      pgliteState.db,
      portfolioRow.slug,
      { viewerUserId: USER_A.id }
    );
    expect(ownerView?.is_owner).toBe(true);
    expect(ownerView?.is_hidden_view).toBe(true);

    const adminView = await getPortfolioDetail(
      pgliteState.db,
      portfolioRow.slug,
      { includeHidden: true }
    );
    expect(adminView?.is_hidden_view).toBe(true);

    // Public API returns 404 for anonymous and 200 for Alice owner
    authMockState.user = null;
    expect(
      (
        await getPublicPortfolioApi(
          new NextRequest(
            `http://localhost:3000/api/portfolios/${portfolioRow.slug}`
          ),
          { params: Promise.resolve({ slug: portfolioRow.slug }) }
        )
      ).status
    ).toBe(404);

    authMockState.user = USER_A;
    const ownerApiRes = await getPublicPortfolioApi(
      new NextRequest(
        `http://localhost:3000/api/portfolios/${portfolioRow.slug}`
      ),
      { params: Promise.resolve({ slug: portfolioRow.slug }) }
    );
    expect(ownerApiRes.status).toBe(200);
    expect(ownerApiRes.headers.get('cache-control')).toBe('private, no-store');

    // Alice submits for public review
    const submitRes = await submitMyGroup(
      new NextRequest(
        `http://localhost:3000/api/my/prompt-groups/${group.id}/submit-public`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ author_display_name: 'Alice M.' }),
        }
      ),
      { params: Promise.resolve({ id: group.id }) }
    );
    expect(submitRes.status).toBe(200);

    // Admin sees it in pending list
    const pendingRes = await getAdminApprovals(
      new NextRequest(
        'http://localhost:3000/api/admin/community-approvals?status=pending_review',
        { headers: { cookie: adminCookie } }
      )
    );
    expect(pendingRes.status).toBe(200);
    const pendingBody = (await pendingRes.json()) as {
      pending_count: number;
      approvals: Array<{ id: string; author_display_name: string }>;
    };
    expect(pendingBody.pending_count).toBe(1);
    expect(pendingBody.approvals[0].id).toBe(group.id);
    expect(pendingBody.approvals[0].author_display_name).toBe('Alice M.');

    // Admin unauth PATCH -> 401
    expect(
      (
        await patchAdminApproval(
          new NextRequest(
            `http://localhost:3000/api/admin/community-approvals/${group.id}`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'approve' }),
            }
          ),
          { params: Promise.resolve({ id: group.id }) }
        )
      ).status
    ).toBe(401);

    // Admin approves
    const approveRes = await patchAdminApproval(
      new NextRequest(
        `http://localhost:3000/api/admin/community-approvals/${group.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: adminCookie,
          },
          body: JSON.stringify({
            action: 'approve',
            display_title: 'Nifty 500 · Community Quality',
          }),
        }
      ),
      { params: Promise.resolve({ id: group.id }) }
    );
    expect(approveRes.status).toBe(200);

    // Public leaderboard now includes it with is_community=true and author_display_name
    const pubSummary = await listPortfoliosSummary(pgliteState.db);
    expect(pubSummary.prompt_groups).toHaveLength(1);
    expect(pubSummary.prompt_groups[0].is_community).toBe(true);
    expect(pubSummary.prompt_groups[0].author_display_name).toBe('Alice M.');
    expect(pubSummary.prompt_groups[0].display_title).toBe(
      'Nifty 500 · Community Quality'
    );
    expect(
      await getPortfolioDetail(pgliteState.db, portfolioRow.slug)
    ).not.toBeNull();

    // Admin revokes -> immediately disappears from public leaderboard & detail
    const revokeRes = await patchAdminApproval(
      new NextRequest(
        `http://localhost:3000/api/admin/community-approvals/${group.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: adminCookie,
          },
          body: JSON.stringify({ action: 'revoke' }),
        }
      ),
      { params: Promise.resolve({ id: group.id }) }
    );
    expect(revokeRes.status).toBe(200);
    expect(
      (await listPortfoliosSummary(pgliteState.db)).prompt_groups
    ).toHaveLength(0);
    expect(
      await getPortfolioDetail(pgliteState.db, portfolioRow.slug)
    ).toBeNull();
    // Still visible to owner!
    expect(
      await getPortfolioDetail(pgliteState.db, portfolioRow.slug, {
        viewerUserId: USER_A.id,
      })
    ).not.toBeNull();
  });
});
