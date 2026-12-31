import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db', () => ({
  getDb: () => ({}),
}));

vi.mock('@/lib/portfolios/service', () => ({
  refreshAllPortfoliosAndPrices: vi.fn(async () => ({
    sync: {
      syncLogId: 1,
      tickersRequested: 10,
      tickersSucceeded: 10,
      tickersFailed: [],
      rowsUpserted: 20,
      latestTradeDate: '2026-12-11',
    },
    portfoliosUpdated: 3,
  })),
}));

import { GET } from './route';

describe('GET /api/cron/update-nav', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects unauthorized cron invocations with 401', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const req = new NextRequest('http://localhost:3000/api/cron/update-nav');
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it('runs EOD refresh when Authorization Bearer matches CRON_SECRET', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const req = new NextRequest('http://localhost:3000/api/cron/update-nav', {
      headers: { Authorization: 'Bearer top-secret' },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { portfoliosUpdated: number };
    expect(body.portfoliosUpdated).toBe(3);
  });

  it('validates ?market query parameter (401 without bearer, 400 on invalid market, 200 on US)', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const unauth = new NextRequest(
      'http://localhost:3000/api/cron/update-nav?market=US'
    );
    expect((await GET(unauth)).status).toBe(401);

    const invalid = new NextRequest(
      'http://localhost:3000/api/cron/update-nav?market=JP',
      { headers: { Authorization: 'Bearer top-secret' } }
    );
    expect((await GET(invalid)).status).toBe(400);

    const validUs = new NextRequest(
      'http://localhost:3000/api/cron/update-nav?market=US',
      { headers: { Authorization: 'Bearer top-secret' } }
    );
    expect((await GET(validUs)).status).toBe(200);
  });
});
