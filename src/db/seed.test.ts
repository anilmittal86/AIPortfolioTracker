import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import {
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  dailyPrices,
} from '@/db/schema';
import { seedDatabase } from '../../scripts/seed';

describe('PostgreSQL Schema & Deterministic Seed Script', () => {
  it('creates all 6 Postgres tables and seeds 120 equities, Nifty 500 benchmark, 14m weekday prices, and 3 demo portfolios idempotently', async () => {
    const client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    const db = drizzle(client, { schema });

    const res1 = await seedDatabase(db, { referenceDate: '2026-12-11' });
    const res2 = await seedDatabase(db, { referenceDate: '2026-12-11' });

    expect(res1).toEqual(res2);
    expect(res1.equities).toBe(120);
    expect(res1.benchmarks).toBe(1);
    expect(res1.portfolios).toBe(3);

    const symbols = await db.select().from(nseSymbols);
    expect(symbols.length).toBe(121);

    const seededPortfolios = await db.select().from(portfolios);
    expect(seededPortfolios.length).toBe(3);

    const byPrompt = new Map(seededPortfolios.map((p) => [p.prompt_text, p]));
    const p1 = byPrompt.get(
      'Find 20 smallcap companies which have low debt, high growth and high profits.'
    )!;
    const p2 = byPrompt.get(
      'Find 100 companies out of Nifty 500 which have the highest FII buying.'
    )!;
    const p3 = byPrompt.get(
      'Find 30 companies which can generate 15% return with minimal risk out of Nifty top 250 companies.'
    )!;

    expect(p1.model_id).toBe('gemini-4-neon');
    expect(p1.benchmark_symbol).toBe('^CRSLDX');
    expect(p1.is_demo_seed).toBe(true);

    expect(p2.model_id).toBe('claude-fable-5-2');
    expect(p2.benchmark_symbol).toBe('^CRSLDX');
    expect(p2.is_demo_seed).toBe(true);

    expect(p3.model_id).toBe('gemini-4-neon');
    expect(p3.benchmark_symbol).toBe('^CRSLDX');
    expect(p3.is_demo_seed).toBe(true);

    for (const [portfolio, expectedCount] of [
      [p1, 20],
      [p2, 100],
      [p3, 30],
    ] as const) {
      const holdings = await db
        .select()
        .from(portfolioHoldings)
        .where(eq(portfolioHoldings.portfolio_id, portfolio.id));

      expect(holdings.length).toBe(expectedCount);
      const weightSum = holdings.reduce(
        (acc, h) => acc + Number(h.weight_pct),
        0
      );
      expect(Math.abs(weightSum - 100)).toBeLessThanOrEqual(0.01);

      for (const h of holdings) {
        expect(h.yf_ticker.endsWith('.NS')).toBe(true);
        expect(Number(h.entry_price)).toBeGreaterThan(0);
        expect(Number(h.units)).toBeGreaterThan(0);
      }

      const navRows = await db
        .select()
        .from(portfolioNavHistory)
        .where(eq(portfolioNavHistory.portfolio_id, portfolio.id));
      navRows.sort((a, b) => a.trade_date.localeCompare(b.trade_date));

      expect(navRows.length).toBeGreaterThanOrEqual(270);
      expect(Number(navRows[0].nav)).toBeCloseTo(100, 2);
      expect(Number(navRows[0].benchmark_nav)).toBeCloseTo(100, 2);
    }

    const priceDates = await db
      .selectDistinct({ trade_date: dailyPrices.trade_date })
      .from(dailyPrices);
    expect(priceDates.length).toBeGreaterThanOrEqual(295);
    for (const row of priceDates) {
      const [y, m, d] = row.trade_date.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      expect(dow).toBeGreaterThanOrEqual(1);
      expect(dow).toBeLessThanOrEqual(5);
    }

    await client.close();
  }, 30_000);
});
