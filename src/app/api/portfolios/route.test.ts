import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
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

  it('serves all 3 seeded demo portfolios with non-null 1M/3M/6M/1Y/ITD/Alpha metrics via GET /api/portfolios', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/portfolios?model=ALL&sort=itd&dir=desc'
    );
    const res = await getPortfolios(req);
    expect(res.status).toBe(200);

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
          alpha: number | null;
        };
      }>;
      available_models: string[];
    };

    expect(body.portfolios).toHaveLength(3);
    expect(body.available_models).toEqual([
      'claude-fable-5-2',
      'gemini-4-neon',
    ]);

    for (const p of body.portfolios) {
      expect(p.is_demo_seed).toBe(true);
      expect(p.metrics.return_1m).not.toBeNull();
      expect(p.metrics.return_3m).not.toBeNull();
      expect(p.metrics.return_6m).not.toBeNull();
      expect(p.metrics.return_1y).not.toBeNull();
      expect(p.metrics.return_itd).not.toBeNull();
      expect(p.metrics.alpha).not.toBeNull();
    }
  });

  it('serves full 100-stock portfolio composition and benchmark override via GET /api/portfolios/[slug]', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/portfolios/nifty500-fii-buying-100-claude-fable-5-2?benchmark=%5ENSEI'
    );
    const res = await getPortfolioBySlug(req, {
      params: Promise.resolve({
        slug: 'nifty500-fii-buying-100-claude-fable-5-2',
      }),
    });
    expect(res.status).toBe(200);

    const detail = (await res.json()) as {
      portfolio: { active_benchmark_symbol: string; model_id: string };
      holdings: Array<{ symbol: string; contribution_pct: number }>;
      nav_series: Array<{ trade_date: string; nav: number }>;
    };

    expect(detail.portfolio.model_id).toBe('claude-fable-5-2');
    expect(detail.portfolio.active_benchmark_symbol).toBe('^NSEI');
    expect(detail.holdings).toHaveLength(100);
    expect(detail.nav_series.length).toBeGreaterThanOrEqual(270);
  });
});
