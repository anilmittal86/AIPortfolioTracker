import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { indexConstituents } from '@/db/schema';
import {
  INDEX_UNIVERSE_REGISTRY,
  loadUniverseConstituentSymbols,
  parseNseConstituentCsv,
  resolveUniverseIndexKey,
  syncIndexConstituents,
  validateHoldingsUniverse,
} from './index-constituents';

describe('index constituents parser, resolver, sync guard, and checker', () => {
  it('parses NSE constituent CSVs preserving M&M / BAJAJ-AUTO, trimming headers, and skipping DUMMY rows', () => {
    const csv = `\uFEFFCompany Name , Industry , Symbol , Series , ISIN Code
"Mahindra & Mahindra Ltd.",Automobile, M&M ,EQ,INE101A01026
"Bajaj Auto Ltd.",Automobile,bajaj-auto,EQ,INE917I01010
"Dummy Demerger Ltd.",Other,DUMMYDEMO,EQ,INE000000000
"HDFC Bank Ltd.",Financial Services,HDFCBANK,EQ,INE040A01034
`;
    const rows = parseNseConstituentCsv(csv, 'https://example.com/list.csv');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      symbol: 'M&M',
      yf_ticker: 'M&M.NS',
      company_name: 'Mahindra & Mahindra Ltd.',
      isin: 'INE101A01026',
    });
    expect(rows[1]).toMatchObject({
      symbol: 'BAJAJ-AUTO',
      yf_ticker: 'BAJAJ-AUTO.NS',
    });
    expect(rows.some((r) => /DUMMY/i.test(r.symbol))).toBe(false);
  });

  it('resolves specific named index universes before broader ones and returns null for unconstrained prompts', () => {
    expect(
      resolveUniverseIndexKey({
        prompt: 'Pick 20 Nifty Smallcap 250 compounders (compare vs Nifty 500)',
        market: 'IN',
      })
    ).toBe('NIFTY_SMALLCAP_250');
    expect(
      resolveUniverseIndexKey({
        universeLabel: 'Nifty Midcap 150',
        prompt: 'High growth stocks',
        market: 'IN',
      })
    ).toBe('NIFTY_MIDCAP_150');
    expect(
      resolveUniverseIndexKey({
        prompt: 'Build a Nifty Next 50 moat portfolio',
        market: 'IN',
      })
    ).toBe('NIFTY_NEXT_50');
    expect(
      resolveUniverseIndexKey({
        prompt: 'Top 25 Nifty 500 GARP stocks',
        market: 'IN',
      })
    ).toBe('NIFTY_500');
    expect(
      resolveUniverseIndexKey({
        prompt: 'Select 10 Nifty 50 leaders',
        market: 'IN',
      })
    ).toBe('NIFTY_50');
    expect(
      resolveUniverseIndexKey({
        prompt: 'Top 15 S&P 500 quality compounders',
        market: 'US',
      })
    ).toBe('SP500');
    expect(
      resolveUniverseIndexKey({
        prompt: 'Top 10 Nasdaq 100 AI winners',
        market: 'US',
      })
    ).toBe('NASDAQ_100');
    expect(
      resolveUniverseIndexKey({
        benchmarkIndex: '^CRSLDX',
        prompt: 'Pick 20 high-quality Indian equities',
        market: 'IN',
      })
    ).toBeNull();
    expect(
      resolveUniverseIndexKey({
        prompt: 'US semiconductor stocks with strong cash flow',
        market: 'US',
      })
    ).toBeNull();
  });

  it('enforces minCount sanity guard on truncated responses and blocks out-of-index tickers like KERNEX', async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema });
    for (const stmt of SCHEMA_DDL_STATEMENTS) {
      await client.exec(stmt);
    }
    try {
      // Seed 450 NIFTY_500 rows (meeting minCount)
      const seedRows = Array.from({ length: INDEX_UNIVERSE_REGISTRY.NIFTY_500.minCount }, (_, idx) => ({
        index_key: 'NIFTY_500',
        symbol: idx === 0 ? 'HDFCBANK' : idx === 1 ? 'M&M' : `SYM${idx}`,
        yf_ticker: idx === 0 ? 'HDFCBANK.NS' : idx === 1 ? 'M&M.NS' : `SYM${idx}.NS`,
        company_name: `Company ${idx}`,
      }));
      await db.insert(indexConstituents).values(seedRows);

      // Truncated fetch must NOT wipe existing valid roster
      const truncated = await syncIndexConstituents(db, ['NIFTY_500'], {
        fetchImpl: async () =>
          new Response('Company Name,Symbol\nOnly One,ONE\n', { status: 200 }),
      });
      expect(truncated[0]).toMatchObject({
        indexKey: 'NIFTY_500',
        status: 'skipped_error',
        count: 1,
      });

      // Validate KERNEX fails while HDFCBANK.NS and M&M pass
      const failedCheck = await validateHoldingsUniverse(db, {
        indexKey: 'NIFTY_500',
        holdings: [
          { symbol: 'HDFCBANK.NS', company_name: 'HDFC Bank' },
          { symbol: 'M&M', company_name: 'Mahindra & Mahindra' },
          { symbol: 'KERNEX.NS', company_name: 'Kernex Microsystems' },
        ],
      });
      expect(failedCheck.status).toBe('failed');
      expect(failedCheck.rosterCount).toBe(450);
      expect(failedCheck.violations).toEqual([
        {
          ticker: 'KERNEX',
          company: 'Kernex Microsystems',
          indexKey: 'NIFTY_500',
          indexLabel: 'Nifty 500',
        },
      ]);

      // Unseeded roster fails open with roster_unavailable
      const unseeded = await validateHoldingsUniverse(db, {
        indexKey: 'NIFTY_SMALLCAP_250',
        holdings: [{ symbol: 'KERNEX', company_name: 'Kernex Microsystems' }],
      });
      expect(unseeded.status).toBe('roster_unavailable');
      expect(unseeded.violations).toEqual([]);

      // loadUniverseConstituentSymbols returns sorted symbols when count >= minCount
      const loaded = await loadUniverseConstituentSymbols(db, {
        prompt: 'Pick 25 Nifty 500 GARP stocks',
        market: 'IN',
      });
      expect(loaded).not.toBeNull();
      expect(loaded?.indexKey).toBe('NIFTY_500');
      expect(loaded?.indexLabel).toBe('Nifty 500');
      expect(loaded?.symbols).toHaveLength(450);
      expect(loaded?.symbols[0]).toBe('HDFCBANK');
      expect(loaded?.symbols[1]).toBe('M&M');
      expect(loaded?.symbols).toEqual([...loaded!.symbols].sort());

      // Returns null when below minCount or unconstrained
      expect(
        await loadUniverseConstituentSymbols(db, {
          prompt: 'Pick 20 Nifty Smallcap 250 stocks',
          market: 'IN',
        })
      ).toBeNull();
      expect(
        await loadUniverseConstituentSymbols(db, {
          prompt: 'Pick 20 quality Indian equities',
          market: 'IN',
        })
      ).toBeNull();
    } finally {
      await client.close();
    }
  });
});
