import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARKET_CAP_SETTINGS,
  buildPortfolioComposition,
  classifyMarketCap,
} from '@/lib/market-data/classification';
import {
  getLatestFinalizedDateIso,
  toYfTicker,
} from '@/lib/market-data/yahoo';
import {
  formatCurrencyAmount,
  getMarketConfig,
  inferMarketFromYfTicker,
} from '@/lib/markets/registry';
import { sha256PromptHash } from '@/lib/prompt-groups/backfill-rules';
import {
  inferUniverseLabel,
  normalizePromptForHash,
} from '@/lib/prompt-groups/helpers';

describe('Multi-market registry, Yahoo ticker/cutoff, classification & prompt hashes', () => {
  it('exposes accurate IN and US market configs and infers market from Yahoo tickers', () => {
    const inCfg = getMarketConfig('IN');
    const usCfg = getMarketConfig('US');

    expect(inCfg.currency).toBe('INR');
    expect(inCfg.benchmarkSymbol).toBe('^CRSLDX');
    expect(inCfg.initialCapital).toBe(1_000_000);
    expect(inCfg.timezone).toBe('Asia/Kolkata');

    expect(usCfg.currency).toBe('USD');
    expect(usCfg.benchmarkSymbol).toBe('^SP500TR');
    expect(usCfg.initialCapital).toBe(100_000);
    expect(usCfg.timezone).toBe('America/New_York');
    expect(usCfg.eodCutoffHour).toBe(16);
    expect(usCfg.eodCutoffMinute).toBe(30);

    expect(inferMarketFromYfTicker('INFY.NS')).toBe('IN');
    expect(inferMarketFromYfTicker('^CRSLDX')).toBe('IN');
    expect(inferMarketFromYfTicker('INFY')).toBe('US');
    expect(inferMarketFromYfTicker('BRK-B')).toBe('US');
    expect(inferMarketFromYfTicker('^SP500TR')).toBe('US');

    expect(formatCurrencyAmount(1234.5, 'USD')).toBe('$1,234.50');
    expect(formatCurrencyAmount(1234.5, 'INR')).toBe('₹1,234.50');
  });

  it('formats US share-class tickers without colliding with NSE tickers', () => {
    expect(toYfTicker('INFY', 'IN')).toBe('INFY.NS');
    expect(toYfTicker('infy.ns', 'IN')).toBe('INFY.NS');
    expect(toYfTicker('INFY', 'US')).toBe('INFY');
    expect(toYfTicker('BRK.B', 'US')).toBe('BRK-B');
    expect(toYfTicker('BRK/B', 'US')).toBe('BRK-B');
    expect(toYfTicker('BF.B', 'US')).toBe('BF-B');
    expect(toYfTicker('^SP500TR', 'US')).toBe('^SP500TR');
    expect(toYfTicker('^CRSLDX', 'IN')).toBe('^CRSLDX');
  });

  it('enforces 16:30 ET finalized EOD cutoff for US equities', () => {
    // 2026-12-31 16:25 EST = 21:25 UTC -> still before 16:30 ET cutoff
    expect(
      getLatestFinalizedDateIso('US', new Date('2026-12-31T21:25:00Z'))
    ).toBe('2026-12-30');

    // 2026-12-31 16:30 EST = 21:30 UTC -> finalized EOD allowed
    expect(
      getLatestFinalizedDateIso('US', new Date('2026-12-31T21:30:00Z'))
    ).toBe('2026-12-31');

    // 2026-12-31 16:35 EST = 21:35 UTC -> finalized EOD allowed
    expect(
      getLatestFinalizedDateIso('US', new Date('2026-12-31T21:35:00Z'))
    ).toBe('2026-12-31');
  });

  it('classifies US market caps in USD billions against $22.7B/$8.0B cutoffs without regressing IN', () => {
    expect(
      classifyMarketCap(
        { market_cap_local: 30 * 1e9 },
        DEFAULT_MARKET_CAP_SETTINGS,
        'US'
      )
    ).toBe('Large Cap');
    expect(
      classifyMarketCap(
        { market_cap_local: 22.7 * 1e9 },
        DEFAULT_MARKET_CAP_SETTINGS,
        'US'
      )
    ).toBe('Large Cap');
    expect(
      classifyMarketCap(
        { market_cap_local: 12 * 1e9 },
        DEFAULT_MARKET_CAP_SETTINGS,
        'US'
      )
    ).toBe('Mid Cap');
    expect(
      classifyMarketCap(
        { market_cap_local: 4.5 * 1e9 },
        DEFAULT_MARKET_CAP_SETTINGS,
        'US'
      )
    ).toBe('Small Cap');
    expect(
      classifyMarketCap(
        { market_cap_local: null },
        DEFAULT_MARKET_CAP_SETTINGS,
        'US'
      )
    ).toBe('Unclassified');

    // IN regression: AMFI overrides market_cap_local/inr
    expect(
      classifyMarketCap(
        { amfi_category: 'Mid Cap', market_cap_local: 200_000 * 1e7 },
        DEFAULT_MARKET_CAP_SETTINGS,
        'IN'
      )
    ).toBe('Mid Cap');

    const usComp = buildPortfolioComposition(
      [
        {
          symbol: 'AAPL',
          weight_pct: 60,
          entry_price: 250,
          latest_price: 255,
          market_cap_local: 3_800 * 1e9,
          sector: 'Technology',
        },
        {
          symbol: 'SMALL',
          weight_pct: 40,
          entry_price: 20,
          latest_price: 21,
          market_cap_local: 2.5 * 1e9,
          sector: 'Industrials',
        },
      ],
      DEFAULT_MARKET_CAP_SETTINGS,
      'US'
    );
    expect(usComp.classification_label).toBe('Yahoo spot (S&P 1500 Cutoffs)');
  });

  it('infers US universes and preserves legacy IN prompt_hash while isolating US prompt_hash', () => {
    expect(inferUniverseLabel('Pick 20 S&P 500 compounders')).toBe('S&P 500');
    expect(inferUniverseLabel('Select 15 Nasdaq 100 leaders')).toBe(
      'Nasdaq 100'
    );
    expect(inferUniverseLabel('Screen 30 Russell 2000 value stocks')).toBe(
      'Russell 2000'
    );
    expect(inferUniverseLabel('Pick 20 S&P MidCap 400 names')).toBe(
      'S&P MidCap 400'
    );

    const prompt = 'Pick 20 quality compounders with low debt.';
    const legacyExpected = createHash('sha256')
      .update(normalizePromptForHash(prompt), 'utf8')
      .digest('hex');
    expect(sha256PromptHash(prompt, 'IN')).toBe(legacyExpected);
    expect(sha256PromptHash(prompt)).toBe(legacyExpected);
    expect(sha256PromptHash(prompt, 'US')).not.toBe(legacyExpected);
  });
});
