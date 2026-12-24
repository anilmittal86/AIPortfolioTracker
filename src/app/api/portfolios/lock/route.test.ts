import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { dailyPrices, portfolios } from '@/db/schema';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
} from '@/lib/auth/admin';
import { formatIstDate } from '@/lib/market-data/yahoo';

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

import { POST as lockPortfolio } from './route';

describe('POST /api/portfolios/lock', () => {
  const originalEnv = { ...process.env };
  let client: PGlite;
  let adminCookie = '';
  const todayIso = formatIstDate(new Date());

  beforeAll(async () => {
    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    pgliteState.db = drizzle(client, { schema });

    await pgliteState.db.insert(dailyPrices).values([
      { yf_ticker: '^CRSLDX', trade_date: todayIso, adj_close: '24500.0000' },
      { yf_ticker: 'TCS.NS', trade_date: todayIso, adj_close: '4100.0000' },
      { yf_ticker: 'INFY.NS', trade_date: todayIso, adj_close: '1900.0000' },
    ]);
  }, 30_000);

  beforeEach(async () => {
    process.env.ADMIN_PASSWORD = 'test-admin-password';
    delete process.env.ADMIN_SESSION_SECRET;
    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('rejects duplicate normalized NSE symbols with HTTP 400', async () => {
    const req = new NextRequest('http://localhost:3000/api/portfolios/lock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        title: 'Duplicate Symbols Test',
        prompt_text: 'Pick 2 stocks.',
        model_id: 'gemini-2.5-pro',
        model_provider: 'google',
        web_search_enabled: false,
        generation_mode: 'manual_import',
        t0_price_date: todayIso,
        holdings: [
          { symbol: 'TCS', weight_pct: 50, rationale: 'First' },
          { symbol: 'tcs.ns', weight_pct: 50, rationale: 'Duplicate' },
        ],
      }),
    });

    const res = await lockPortfolio(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/Duplicate NSE symbols/i);
  });

  it('prevents double-locking the same portfolio within 2 minutes (recent duplicate guard and idempotency_key)', async () => {
    const key = '11111111-2222-4333-8444-555555555555';
    const payload = {
      idempotency_key: key,
      title: 'Idempotent IT Duo',
      prompt_text: 'Pick TCS and INFY equally.',
      model_id: 'gemini-2.5-pro',
      model_provider: 'google',
      web_search_enabled: false,
      generation_mode: 'manual_import',
      t0_price_date: todayIso,
      benchmark_symbol: '^CRSLDX',
      benchmark_entry_price: 24500,
      holdings: [
        { symbol: 'TCS', weight_pct: 50, entry_price: 4100, rationale: 'IT leader' },
        { symbol: 'INFY', weight_pct: 50, entry_price: 1900, rationale: 'Cloud IT' },
      ],
    };

    const req1 = new NextRequest('http://localhost:3000/api/portfolios/lock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify(payload),
    });
    const res1 = await lockPortfolio(req1);
    expect(res1.status).toBe(201);
    const body1 = (await res1.json()) as { portfolio: { id: string; slug: string } };

    // Retry with same idempotency_key -> 200 duplicate:true
    const req2 = new NextRequest('http://localhost:3000/api/portfolios/lock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify(payload),
    });
    const res2 = await lockPortfolio(req2);
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as {
      portfolio: { id: string; slug: string };
      duplicate?: boolean;
    };
    expect(body2.duplicate).toBe(true);
    expect(body2.portfolio.id).toBe(body1.portfolio.id);

    // Retry with a different idempotency_key inside 2 min -> DB guard catches it
    const req3 = new NextRequest('http://localhost:3000/api/portfolios/lock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        ...payload,
        idempotency_key: '99999999-2222-4333-8444-555555555555',
      }),
    });
    const res3 = await lockPortfolio(req3);
    expect(res3.status).toBe(200);
    const body3 = (await res3.json()) as {
      portfolio: { id: string; slug: string };
      duplicate?: boolean;
    };
    expect(body3.duplicate).toBe(true);
    expect(body3.portfolio.id).toBe(body1.portfolio.id);

    const rows = await pgliteState.db.select().from(portfolios);
    expect(rows).toHaveLength(1);
  });
});
