import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
  type CitedSourceItem,
} from '@/db/schema';
import {
  getPortfolioDetail,
  lockValidatedPortfolio,
} from '@/lib/portfolios/service';
import type { PortfolioValidationPreview } from '@/lib/portfolios/preview-helpers';
import {
  formatSourceDisplayTitle,
  isIndexConstituentDirectorySource,
  matchHoldingSources,
  resolveHoldingSourcesAndReverseMap,
  sortSourcesByMatchedTickers,
} from '@/lib/portfolios/source-matching';

describe('Deterministic Source Matching & Dossier Rationale Round-Trip', () => {
  it('matches explicit ticker/company mentions, ignores bare domains, guards short tickers, and caps at 2 sources', () => {
    const sources: CitedSourceItem[] = [
      {
        url: 'https://quantsapp.com',
        domain: 'quantsapp.com',
        title: 'quantsapp.com',
        excerpt: '',
        cited: false,
      },
      {
        url: 'https://ebitta.com/screens/momentum-q4-2026',
        domain: 'ebitta.com',
        title: 'Momentum Screener Update',
        excerpt:
          'Top 3M gainers include FORCEMOT and FINEORG alongside rising Ather Energy volumes.',
        cited: true,
      },
      {
        url: 'https://flashfinance.news/india/auto-surge',
        domain: 'flashfinance.news',
        title: 'Auto rally led by Force Motors and FORCEMOT breakout',
        excerpt: 'In lowercase prose, the word hal and bse should not trigger matches.',
        cited: true,
      },
      {
        url: 'https://economictimes.indiatimes.com/markets/forcemot-3rd',
        domain: 'economictimes.indiatimes.com',
        title: 'FORCEMOT hits fresh high',
        excerpt: 'Third valid source for FORCEMOT should be capped at 2.',
        cited: true,
      },
      {
        url: 'https://mint.example/news/hal-orders',
        domain: 'mint.example',
        title: 'HAL bags defense avionics contract',
        excerpt: 'Exact uppercase HAL ticker match.',
        cited: false,
      },
    ];

    const result = matchHoldingSources({
      holdings: [
        { symbol: 'FORCEMOT', company_name: 'Force Motors Limited' },
        { symbol: 'FINEORG', company_name: 'Fine Organic Industries Limited' },
        { symbol: 'ATHERENERG', company_name: 'Ather Energy Limited' },
        { symbol: 'HAL', company_name: 'Hindustan Aeronautics Limited' },
        { symbol: 'BSE', company_name: 'BSE Limited' },
      ],
      sources,
    });

    // FORCEMOT matches 2 sources (capped at 2) and excludes bare quantsapp.com
    expect(result.sourcesBySymbol.FORCEMOT).toHaveLength(2);
    expect(result.sourcesBySymbol.FORCEMOT.map((s) => s.domain)).toEqual([
      'ebitta.com',
      'flashfinance.news',
    ]);

    // FINEORG matches ebitta.com via ticker
    expect(result.sourcesBySymbol.FINEORG.map((s) => s.domain)).toEqual([
      'ebitta.com',
    ]);

    // ATHERENERG matches ebitta.com via distinctive company name "Ather Energy"
    expect(result.sourcesBySymbol.ATHERENERG.map((s) => s.domain)).toEqual([
      'ebitta.com',
    ]);

    // HAL matches mint.example (uppercase) but NOT flashfinance.news (lowercase "hal")
    expect(result.sourcesBySymbol.HAL.map((s) => s.domain)).toEqual([
      'mint.example',
    ]);

    // BSE must NOT match lowercase "bse" in prose
    expect(result.sourcesBySymbol.BSE).toEqual([]);

    // Reverse map lists matched tickers per URL
    expect(
      result.matchedTickersByUrl['https://ebitta.com/screens/momentum-q4-2026']
    ).toEqual(['FORCEMOT', 'FINEORG', 'ATHERENERG']);
    expect(result.matchedTickersByUrl['https://quantsapp.com']).toBeUndefined();
  });

  it('prefers saved holding.source_urls over heuristic matching when present', () => {
    const sources: CitedSourceItem[] = [
      {
        url: 'https://saved.example/tcs-report',
        domain: 'saved.example',
        title: 'Q3 IT Outlook',
        excerpt: 'Sector overview.',
        cited: true,
      },
      {
        url: 'https://heuristic.example/tcs-mention',
        domain: 'heuristic.example',
        title: 'TCS leads bookings',
        excerpt: 'Explicit mention.',
        cited: false,
      },
    ];

    const resolved = resolveHoldingSourcesAndReverseMap({
      holdings: [
        {
          symbol: 'TCS',
          company_name: 'Tata Consultancy Services Limited',
          source_urls: ['https://saved.example/tcs-report'],
        },
        {
          symbol: 'INFY',
          company_name: 'Infosys Limited',
          source_urls: null,
        },
      ],
      sources,
    });

    expect(resolved.sourcesBySymbol.TCS.map((s) => s.domain)).toEqual([
      'saved.example',
    ]);
    expect(resolved.matchedTickersByUrl['https://saved.example/tcs-report']).toEqual([
      'TCS',
    ]);
    expect(resolved.sourcesBySymbol.INFY).toEqual([]);
  });

  it('formats raw file URL titles cleanly while preserving HTML titles and handling malformed URLs', () => {
    expect(
      formatSourceDisplayTitle({
        url: 'https://nsearchives.nseindia.com/content/indices/ind_niftynext50list.csv',
        title:
          'https://nsearchives.nseindia.com/content/indices/ind_niftynext50list.csv',
        domain: 'nsearchives.nseindia.com',
      })
    ).toBe('ind_niftynext50list.csv');

    expect(
      formatSourceDisplayTitle({
        url: 'https://example.com/reports/Annual%20Report%202026.pdf',
        title: '   ',
        domain: 'example.com',
      })
    ).toBe('Annual Report 2026.pdf');

    expect(
      formatSourceDisplayTitle({
        url: 'https://arthneeti.com/nifty-next-50-analysis/',
        title: 'Nifty Next 50 Quality Screen — Arthneeti',
        domain: 'arthneeti.com',
      })
    ).toBe('Nifty Next 50 Quality Screen — Arthneeti');

    expect(
      formatSourceDisplayTitle({
        url: 'https://arthneeti.com/screens/momentum-list/',
        title: '',
        domain: 'arthneeti.com',
      })
    ).toBe('arthneeti.com/screens/momentum-list');

    expect(
      formatSourceDisplayTitle({
        url: 'not a valid url',
        title: '',
        domain: 'fallback.example',
      })
    ).toBe('fallback.example');
  });

  it('sorts Sources Consulted by linked-holding count descending with stable tie-breaking', () => {
    const sources: CitedSourceItem[] = [
      {
        url: 'https://index.example/list.csv',
        domain: 'index.example',
        title: 'list.csv',
        cited: false,
      },
      {
        url: 'https://univest.in/tie-a',
        domain: 'univest.in',
        title: 'Tie A',
        cited: true,
      },
      {
        url: 'https://arthneeti.com/top-3',
        domain: 'arthneeti.com',
        title: 'Top 3',
        cited: true,
      },
      {
        url: 'https://quantsapp.com/tie-b',
        domain: 'quantsapp.com',
        title: 'Tie B',
        cited: true,
      },
    ];

    const sorted = sortSourcesByMatchedTickers(sources, {
      'https://arthneeti.com/top-3': ['A', 'B', 'C'],
      'https://univest.in/tie-a': ['D'],
      'https://quantsapp.com/tie-b': ['E'],
    });

    expect(sorted.map((s) => s.domain)).toEqual([
      'arthneeti.com',
      'univest.in',
      'quantsapp.com',
      'index.example',
    ]);
  });

  it('classifies index-constituent CSV directories accurately without flagging stock screeners', () => {
    expect(
      isIndexConstituentDirectorySource({
        url: 'https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv',
      })
    ).toBe(true);
    expect(
      isIndexConstituentDirectorySource({
        url: 'https://nsearchives.nseindia.com/content/indices/ind_niftynext50list.csv',
      })
    ).toBe(true);
    expect(
      isIndexConstituentDirectorySource({
        url: 'https://niftyindices.com/IndexConstituent/ind_nifty500list.csv',
      })
    ).toBe(true);
    expect(
      isIndexConstituentDirectorySource({
        url: 'https://example.org/data/snapshot',
        snippet: 'Company Name,Industry,Symbol,Series,ISIN Code\nTCS,IT,TCS,EQ,INE467B01029',
      })
    ).toBe(true);

    // Legitimate screeners and research sites MUST remain false
    for (const url of [
      'https://univest.in/stocks/fincables-analysis',
      'https://arthneeti.com/nifty-smallcap-250-momentum',
      'https://bullkarma.com/screens/high-roce',
      'https://ebitta.com/reports/momentum-2026',
      'https://marketping.in/insights/smallcap-leaders',
    ]) {
      expect(isIndexConstituentDirectorySource({ url })).toBe(false);
    }
  });

  it('filters constituent CSVs at read time without falling back to legacy matching and ranks real evidence above the CSV', () => {
    const csvUrl =
      'https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv';
    const univestUrl = 'https://univest.in/stocks/fincables-screen';

    const sources: CitedSourceItem[] = [
      {
        url: csvUrl,
        domain: 'nsearchives.nseindia.com',
        title: csvUrl,
        excerpt: 'Company Name,Industry,Symbol,Series,ISIN Code',
        cited: true,
      },
      {
        url: univestUrl,
        domain: 'univest.in',
        title: 'FINCABLES Financial Metrics',
        excerpt: 'Strong ROE and operating cash flow across FY26.',
        cited: true,
      },
    ];

    // 20 holdings saved with CSV URL; only FINCABLES also references univest.in
    const holdings = Array.from({ length: 20 }, (_, i) => {
      if (i === 0) {
        return {
          symbol: 'FINCABLES',
          company_name: 'Finolex Cables Limited',
          source_urls: [csvUrl, univestUrl],
        };
      }
      return {
        symbol: `STOCK${i}`,
        company_name: `Sample Stock ${i} Limited`,
        source_urls: [csvUrl],
      };
    });

    const resolved = resolveHoldingSourcesAndReverseMap({ holdings, sources });
    expect(resolved.sourcesBySymbol.FINCABLES.map((s) => s.domain)).toEqual([
      'univest.in',
    ]);
    for (let i = 1; i < 20; i++) {
      expect(resolved.sourcesBySymbol[`STOCK${i}`]).toEqual([]);
    }

    expect(resolved.matchedTickersByUrl[csvUrl]).toBeUndefined();
    expect(resolved.matchedTickersByUrl[univestUrl]).toEqual(['FINCABLES']);

    const ordered = sortSourcesByMatchedTickers(
      sources,
      resolved.matchedTickersByUrl
    );
    expect(ordered.map((s) => s.domain)).toEqual([
      'univest.in',
      'nsearchives.nseindia.com',
    ]);
    // CSV remains in portfolio-level Sources Consulted
    expect(ordered).toHaveLength(2);
  });

  describe('PGlite lockValidatedPortfolio & getPortfolioDetail round-trip', () => {
    let client: PGlite;
    let db: ReturnType<typeof drizzle<typeof schema>>;

    beforeAll(async () => {
      client = new PGlite();
      for (const ddl of SCHEMA_DDL_STATEMENTS) {
        await client.exec(ddl);
      }
      db = drizzle(client, { schema });
    }, 30_000);

    beforeEach(async () => {
      await db.delete(portfolioNavHistory);
      await db.delete(portfolioHoldings);
      await db.delete(portfolios);
      await db.delete(promptGroups);
      await db.delete(dailyPrices);
      await db.delete(nseSymbols);
    });

    afterAll(async () => {
      await client.close();
    });

    it('persists new dossier/rationale fields and handles legacy null rows cleanly without fabrication', async () => {
      const preview: PortfolioValidationPreview = {
        title: 'Momentum Dossier Round-Trip',
        prompt_text: 'Pick top 2 Nifty 500 momentum leaders.',
        model_id: 'openai/gpt-6.3-astra',
        model_provider: 'openrouter',
        web_search_enabled: true,
        generation_mode: 'api_web_search',
        market: 'IN',
        currency: 'INR',
        benchmark_symbol: '^CRSLDX',
        benchmark_entry_price: 24000,
        t0_price_date: '2026-12-30',
        initial_capital: 1_000_000,
        requested_count: 2,
        max_weight_pct: 60,
        stale_warning: null,
        valid_holdings: [
          {
            symbol: 'FORCEMOT',
            yf_ticker: 'FORCEMOT.NS',
            company_name: 'Force Motors Limited',
            weight_pct: 60,
            original_weight_pct: 60,
            entry_price: 10000,
            price_date: '2026-12-30',
            units: 60,
            rationale: 'High 3M relative strength and earnings acceleration.',
            weight_rationale: '60% tier — #1 3M momentum score',
            source_urls: ['https://ebitta.com/screens/momentum-2026'],
          },
          {
            symbol: 'TCS',
            yf_ticker: 'TCS.NS',
            company_name: 'Tata Consultancy Services Limited',
            weight_pct: 40,
            original_weight_pct: 40,
            entry_price: 4000,
            price_date: '2026-12-30',
            units: 100,
            rationale: 'Defensive large-cap ballast reducing volatility.',
            weight_rationale: null,
            source_urls: null,
          },
        ],
        rejected_symbols: [],
        weight_validation: { valid: true, sumPct: 100, deltaPct: 0, errors: [] },
        raw_valid_weight_sum: 100,
        auto_normalized: false,
        can_lock: true,
        blocking_errors: [],
        fetched_bars: [
          { yfTicker: '^CRSLDX', tradeDate: '2026-12-30', adjClose: 24000 },
          { yfTicker: 'FORCEMOT.NS', tradeDate: '2026-12-30', adjClose: 10000 },
          { yfTicker: 'TCS.NS', tradeDate: '2026-12-30', adjClose: 4000 },
        ],
        methodology_notes: ['Ranked by 3M momentum with low drawdown filter.'],
        excluded_candidates: [
          { symbol: 'CUPID', reason: 'Elevated intraday volatility.' },
        ],
        limitations: ['Qualitative liquidity review; no volume feed queried.'],
        cited_sources: [
          {
            url: 'https://ebitta.com/screens/momentum-2026',
            domain: 'ebitta.com',
            title: 'Momentum Screen Dec 2026',
            excerpt: 'FORCEMOT leads auto segment returns.',
            cited: true,
          },
        ],
      };

      const locked = await lockValidatedPortfolio(db, preview, {
        new_prompt_group: {
          display_title: 'Nifty 500 · Momentum Test',
          initialVisibility: 'public',
        },
      });

      const detail = await getPortfolioDetail(db, locked.slug);
      expect(detail).not.toBeNull();
      expect(detail!.portfolio.excluded_candidates).toEqual([
        { symbol: 'CUPID', reason: 'Elevated intraday volatility.' },
      ]);
      expect(detail!.portfolio.limitations).toEqual([
        'Qualitative liquidity review; no volume feed queried.',
      ]);

      const forceRow = detail!.holdings.find((h) => h.symbol === 'FORCEMOT')!;
      expect(forceRow.weight_rationale).toBe('60% tier — #1 3M momentum score');
      expect(forceRow.matched_sources?.map((s) => s.domain)).toEqual([
        'ebitta.com',
      ]);

      // Legacy / null row has no fabricated weight_rationale or matched sources
      const tcsRow = detail!.holdings.find((h) => h.symbol === 'TCS')!;
      expect(tcsRow.weight_rationale).toBeNull();
      expect(tcsRow.matched_sources).toEqual([]);

      expect(
        detail!.source_matched_tickers?.[
          'https://ebitta.com/screens/momentum-2026'
        ]
      ).toEqual(['FORCEMOT']);
    });
  });
});
