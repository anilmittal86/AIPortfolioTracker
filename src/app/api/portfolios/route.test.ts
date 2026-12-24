import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { seedDatabase } from '../../../../scripts/seed';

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

import { GET as getPortfolios } from './route';
import { GET as getPortfolioBySlug } from './[slug]/route';

describe('API Routes Smoke Test against Seeded PostgreSQL', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    pgliteState.db = drizzle(client, { schema });
    await seedDatabase(pgliteState.db, { referenceDate: '2026-12-11' });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  it('serves all 3 seeded demo portfolios plus Nifty 500 baseline via GET /api/portfolios', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/portfolios?model=ALL&sort=itd&dir=desc'
    );
    const res = await getPortfolios(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('Server-Timing')).toMatch(/^app;dur=\d+\.\d$/);

    const body = (await res.json()) as {
      portfolios: Array<{
        slug: string;
        is_demo_seed: boolean;
        stocks_count: number;
        metrics: {
          return_1m: number | null;
          return_3m: number | null;
          return_6m: number | null;
          return_1y: number | null;
          return_itd: number | null;
        };
      }>;
      nifty500_baseline: {
        return_1m: number | null;
        return_3m: number | null;
        return_6m: number | null;
        return_1y: number | null;
        as_of_date: string | null;
      };
      latest_eod_date: string | null;
      available_models: string[];
    };

    expect(body.portfolios).toHaveLength(3);
    expect(body.available_models).toEqual([
      'claude-fable-5-2',
      'gemini-4-neon',
    ]);
    expect(body.nifty500_baseline.return_1m).toBeNull();
    expect(body.nifty500_baseline.return_1y).toBeNull();
    expect(body.nifty500_baseline.as_of_date).toBe('2026-12-11');
    expect(body.latest_eod_date).toBe('2026-12-11');

    for (const p of body.portfolios) {
      expect(p.is_demo_seed).toBe(true);
      expect(p.metrics.return_1m).not.toBeNull();
      expect(p.metrics.return_3m).not.toBeNull();
      expect(p.metrics.return_6m).not.toBeNull();
      expect(p.metrics.return_1y).not.toBeNull();
      expect(p.metrics.return_itd).not.toBeNull();
    }
  });

  it('serves full 100-stock portfolio detail and same-window Nifty 500 returns via GET /api/portfolios/[slug]', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/portfolios/nifty500-fii-buying-100-claude-fable-5-2'
    );
    const res = await getPortfolioBySlug(req, {
      params: Promise.resolve({
        slug: 'nifty500-fii-buying-100-claude-fable-5-2',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Server-Timing')).toMatch(/^app;dur=\d+\.\d$/);

    const detail = (await res.json()) as {
      portfolio: { model_id: string; benchmark_symbol: string };
      metrics: {
        return_1y: number | null;
        benchmark_1y: number | null;
        benchmark_itd: number | null;
      };
      holdings: Array<{
        symbol: string;
        entry_price: number;
        latest_price: number;
        stock_return_pct: number;
      }>;
    };

    expect(detail.portfolio.model_id).toBe('claude-fable-5-2');
    expect(detail.portfolio.benchmark_symbol).toBe('^CRSLDX');
    expect(detail.metrics.return_1y).not.toBeNull();
    expect(detail.metrics.benchmark_1y).not.toBeNull();
    expect(detail.metrics.benchmark_itd).not.toBeNull();
    expect(detail.holdings).toHaveLength(100);
    expect(detail.holdings[0].latest_price).toBeGreaterThan(0);
    expect(Number.isFinite(detail.holdings[0].stock_return_pct)).toBe(true);
  });
});
