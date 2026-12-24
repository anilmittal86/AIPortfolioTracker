import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db', () => ({
  getDb: () => ({}),
}));

vi.mock('@/lib/llm/discovery', () => ({
  clearDiscoveryCache: vi.fn(),
  discoverAvailableModels: vi.fn().mockResolvedValue({
    models: [],
    configuredProviders: [],
    providerStatus: [],
    warnings: [],
  }),
}));

vi.mock('@/lib/llm/router', async () => {
  const actual = await vi.importActual<typeof import('@/lib/llm/router')>(
    '@/lib/llm/router'
  );
  return {
    ...actual,
    generatePortfolioWithLlm: vi.fn(),
    generateReplacementHoldingsWithLlm: vi.fn(),
  };
});

vi.mock('@/lib/portfolios/validator', () => ({
  validatePortfolioCandidate: vi.fn(),
  verifySingleTicker: vi.fn(),
  verifyReplacementCandidates: vi.fn(),
}));

vi.mock('@/lib/portfolios/cached', () => ({
  getCachedPortfolioDetail: vi.fn().mockResolvedValue(null),
  getCachedPortfolioDetailWithFallback: vi.fn().mockResolvedValue(null),
  getCachedPortfoliosSummaryWithFallback: vi.fn().mockResolvedValue({
    portfolios: [],
    available_models: [],
    nifty500_baseline: {
      return_1m: null,
      return_3m: null,
      return_6m: null,
      return_1y: null,
      as_of_date: null,
    },
    latest_eod_date: null,
  }),
  revalidatePortfoliosCache: vi.fn(),
}));

vi.mock('@/lib/portfolios/service', () => ({
  cachePreviewMarketData: vi.fn(),
  prepareLockPreviewFromSnapshot: vi.fn(),
  lockValidatedPortfolio: vi.fn(),
  getPortfolioDetail: vi.fn().mockResolvedValue(null),
  renamePortfolioBySlug: vi.fn(),
  deletePortfolioBySlug: vi.fn(),
  refreshAllPortfoliosAndPrices: vi.fn(),
  listPortfoliosSummary: vi.fn().mockResolvedValue({
    portfolios: [],
    available_models: [],
    nifty500_baseline: {
      symbol: '^CRSLDX',
      name: 'Nifty 500',
      return_1m: null,
      return_3m: null,
      return_6m: null,
      return_1y: null,
      as_of_date: null,
    },
    latest_eod_date: null,
  }),
}));

import { POST as adminLoginPost } from '@/app/api/admin/login/route';
import { POST as adminLogoutPost } from '@/app/api/admin/logout/route';
import { GET as llmModelsGet } from '@/app/api/llm/models/route';
import { POST as lockPost } from '@/app/api/portfolios/lock/route';
import { POST as previewPost } from '@/app/api/portfolios/preview/route';
import { POST as replaceMissingPost } from '@/app/api/portfolios/replace-missing/route';
import { GET as portfoliosGet } from '@/app/api/portfolios/route';
import { POST as verifyTickerPost } from '@/app/api/portfolios/verify-ticker/route';
import {
  DELETE as portfolioDelete,
  GET as portfolioGet,
  PATCH as portfolioPatch,
} from '@/app/api/portfolios/[slug]/route';
import { POST as syncPricesPost } from '@/app/api/sync/prices/route';
import { middleware } from '@/middleware';
import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionToken,
  isAdminPasswordConfigured,
  isProtectedAdminApiPath,
  requireAdminApiAuth,
  verifyAdminPassword,
  verifyAdminSessionToken,
} from '@/lib/auth/admin';

describe('Admin HMAC Auth & Protected Routes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.useRealTimers();
    process.env = { ...originalEnv };
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_SESSION_SECRET;
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...originalEnv };
  });

  it('creates and verifies apb_admin_session tokens with 7-day TTL', async () => {
    process.env.ADMIN_PASSWORD = 'super-secret-admin-pass';
    expect(isAdminPasswordConfigured()).toBe(true);
    expect(await verifyAdminPassword('super-secret-admin-pass')).toBe(true);
    expect(await verifyAdminPassword('wrong-pass')).toBe(false);

    const token = await createAdminSessionToken();
    expect(token.split('.')).toHaveLength(2);
    expect(await verifyAdminSessionToken(token)).toBe(true);

    const [payloadB64, sigB64] = token.split('.');
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { role: string; iat: number; exp: number };
    expect(decoded.role).toBe('admin');
    expect(decoded.exp - decoded.iat).toBe(ADMIN_SESSION_TTL_SECONDS);
    expect(sigB64.length).toBeGreaterThan(20);
  });

  it('rejects tampered tokens, wrong secrets, and expired tokens', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T00:00:00Z'));

    process.env.ADMIN_PASSWORD = 'super-secret-admin-pass';
    process.env.ADMIN_SESSION_SECRET = 'signing-secret-a';

    const token = await createAdminSessionToken();
    expect(await verifyAdminSessionToken(token)).toBe(true);

    // Tampered payload
    const [payloadB64, sigB64] = token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        role: 'superadmin',
        iat: 1000,
        exp: 9999999999,
      }),
      'utf8'
    ).toString('base64url');
    expect(await verifyAdminSessionToken(`${tamperedPayload}.${sigB64}`)).toBe(
      false
    );

    // Tampered signature
    const badSig = `${sigB64.slice(0, -2)}aa`;
    expect(await verifyAdminSessionToken(`${payloadB64}.${badSig}`)).toBe(
      false
    );

    // Wrong signing secret
    process.env.ADMIN_SESSION_SECRET = 'signing-secret-b';
    expect(await verifyAdminSessionToken(token)).toBe(false);

    // Expired token (> 7 days)
    process.env.ADMIN_SESSION_SECRET = 'signing-secret-a';
    vi.advanceTimersByTime((ADMIN_SESSION_TTL_SECONDS + 5) * 1000);
    expect(await verifyAdminSessionToken(token)).toBe(false);
  });

  it('fails closed with 503 when ADMIN_PASSWORD is missing', async () => {
    expect(isAdminPasswordConfigured()).toBe(false);
    expect(await verifyAdminPassword('anything')).toBe(false);
    expect(await verifyAdminSessionToken('abc.def')).toBe(false);

    const authErr = await requireAdminApiAuth(
      new NextRequest('http://localhost:3000/api/portfolios/preview', {
        method: 'POST',
      })
    );
    expect(authErr?.status).toBe(503);
    expect(await authErr?.json()).toEqual({
      error: 'Admin password is not configured',
    });

    const loginRes = await adminLoginPost(
      new NextRequest('http://localhost:3000/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'anything' }),
      })
    );
    expect(loginRes.status).toBe(503);
  });

  it('authenticates via /api/admin/login, slows wrong passwords, and clears cookie on logout', async () => {
    process.env.ADMIN_PASSWORD = 'correct-admin-password';

    const t0 = Date.now();
    const badRes = await adminLoginPost(
      new NextRequest('http://localhost:3000/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      })
    );
    const elapsedMs = Date.now() - t0;
    expect(badRes.status).toBe(401);
    expect(elapsedMs).toBeGreaterThanOrEqual(350);

    const okRes = await adminLoginPost(
      new NextRequest('http://localhost:3000/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'correct-admin-password' }),
      })
    );
    expect(okRes.status).toBe(200);
    const cookie = okRes.cookies.get(ADMIN_SESSION_COOKIE_NAME);
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('lax');
    expect(cookie?.path).toBe('/');
    expect(cookie?.maxAge).toBe(ADMIN_SESSION_TTL_SECONDS);
    expect(await verifyAdminSessionToken(cookie?.value)).toBe(true);

    const logoutRes = await adminLogoutPost(
      new NextRequest('http://localhost:3000/api/admin/logout', {
        method: 'POST',
      })
    );
    expect(logoutRes.status).toBe(200);
    const cleared = logoutRes.cookies.get(ADMIN_SESSION_COOKIE_NAME);
    expect(cleared?.maxAge).toBe(0);
    expect(cleared?.value).toBe('');
  });

  it('blocks unauthenticated requests (401) across all admin and mutation routes while leaving public GET routes accessible', async () => {
    process.env.ADMIN_PASSWORD = 'correct-admin-password';

    const previewRes = await previewPost(
      new NextRequest('http://localhost:3000/api/portfolios/preview', {
        method: 'POST',
        body: '{}',
      })
    );
    expect(previewRes.status).toBe(401);

    const lockRes = await lockPost(
      new NextRequest('http://localhost:3000/api/portfolios/lock', {
        method: 'POST',
        body: '{}',
      })
    );
    expect(lockRes.status).toBe(401);

    const verifyRes = await verifyTickerPost(
      new NextRequest('http://localhost:3000/api/portfolios/verify-ticker', {
        method: 'POST',
        body: '{}',
      })
    );
    expect(verifyRes.status).toBe(401);

    const replaceRes = await replaceMissingPost(
      new NextRequest('http://localhost:3000/api/portfolios/replace-missing', {
        method: 'POST',
        body: '{}',
      })
    );
    expect(replaceRes.status).toBe(401);

    const patchRes = await portfolioPatch(
      new NextRequest('http://localhost:3000/api/portfolios/demo-slug', {
        method: 'PATCH',
        body: '{"title":"New"}',
      }),
      { params: Promise.resolve({ slug: 'demo-slug' }) }
    );
    expect(patchRes.status).toBe(401);

    const deleteRes = await portfolioDelete(
      new NextRequest('http://localhost:3000/api/portfolios/demo-slug', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ slug: 'demo-slug' }) }
    );
    expect(deleteRes.status).toBe(401);

    const syncRes = await syncPricesPost(
      new NextRequest('http://localhost:3000/api/sync/prices', {
        method: 'POST',
        body: '{}',
      })
    );
    expect(syncRes.status).toBe(401);

    const modelsRes = await llmModelsGet(
      new NextRequest('http://localhost:3000/api/llm/models', {
        method: 'GET',
      })
    );
    expect(modelsRes.status).toBe(401);

    // Public read endpoints remain open without admin cookie
    const listRes = await portfoliosGet(
      new NextRequest('http://localhost:3000/api/portfolios', { method: 'GET' })
    );
    expect(listRes.status).toBe(200);

    const detailRes = await portfolioGet(
      new NextRequest('http://localhost:3000/api/portfolios/missing-slug', {
        method: 'GET',
      }),
      { params: Promise.resolve({ slug: 'missing-slug' }) }
    );
    expect(detailRes.status).toBe(404);

    // Middleware route classification check
    expect(isProtectedAdminApiPath('/api/llm/models', 'GET')).toBe(true);
    expect(isProtectedAdminApiPath('/api/sync/prices', 'POST')).toBe(true);
    expect(isProtectedAdminApiPath('/api/portfolios/preview', 'POST')).toBe(
      true
    );
    expect(isProtectedAdminApiPath('/api/portfolios/demo', 'PATCH')).toBe(true);
    expect(isProtectedAdminApiPath('/api/portfolios/demo', 'DELETE')).toBe(
      true
    );
    expect(isProtectedAdminApiPath('/api/portfolios', 'GET')).toBe(false);
    expect(isProtectedAdminApiPath('/api/portfolios/demo', 'GET')).toBe(false);
    expect(isProtectedAdminApiPath('/api/portfolios/demo/export', 'GET')).toBe(
      false
    );
    expect(isProtectedAdminApiPath('/api/cron/update-nav', 'GET')).toBe(false);
    expect(isProtectedAdminApiPath('/api/admin/login', 'POST')).toBe(false);
    expect(isProtectedAdminApiPath('/api/admin/logout', 'POST')).toBe(false);
  });

  it('enforces admin session in middleware for admin APIs while leaving public pages and cron open', async () => {
    delete process.env.APP_PASSWORD;
    process.env.ADMIN_PASSWORD = 'correct-admin-password';

    const homeRes = await middleware(
      new NextRequest('http://localhost:3000/', { method: 'GET' })
    );
    expect(homeRes.status).toBe(200);

    const adminPageRes = await middleware(
      new NextRequest('http://localhost:3000/admin', { method: 'GET' })
    );
    expect(adminPageRes.status).toBe(200);

    const cronRes = await middleware(
      new NextRequest('http://localhost:3000/api/cron/update-nav', {
        method: 'GET',
      })
    );
    expect(cronRes.status).toBe(200);

    const unauthPreview = await middleware(
      new NextRequest('http://localhost:3000/api/portfolios/preview', {
        method: 'POST',
      })
    );
    expect(unauthPreview.status).toBe(401);

    const validToken = await createAdminSessionToken();
    const authedPreview = await middleware(
      new NextRequest('http://localhost:3000/api/portfolios/preview', {
        method: 'POST',
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE_NAME}=${validToken}`,
        },
      })
    );
    expect(authedPreview.status).toBe(200);

    delete process.env.ADMIN_PASSWORD;
    const unconfiguredSync = await middleware(
      new NextRequest('http://localhost:3000/api/sync/prices', {
        method: 'POST',
      })
    );
    expect(unconfiguredSync.status).toBe(503);
  });
});
