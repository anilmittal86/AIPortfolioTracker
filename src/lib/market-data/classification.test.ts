import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARKET_CAP_SETTINGS,
  buildPortfolioComposition,
  classifyMarketCap,
  classifySector,
  computeCurrentDriftedWeights,
  formatAmfiPeriodLabel,
  pickMostFrequentAmfiPeriod,
} from './classification';
import { parseAmfiUploadBuffer } from './metadata';

describe('market-cap classification & drifted weights', () => {
  it('enforces AMFI override > dynamic market_cap_inr vs DB cutoffs > Unclassified', () => {
    const customSettings = {
      large_cap_cutoff_cr: 100000,
      mid_cap_cutoff_cr: 30000,
      cutoffs_label: 'AMFI Jan 2027',
    };

    // AMFI overrides even if market_cap_inr says Large Cap
    expect(
      classifyMarketCap(
        {
          amfi_category: 'Mid Cap',
          market_cap_inr: 150000 * 1e7,
        },
        customSettings
      )
    ).toBe('Mid Cap');

    // Dynamic cutoffs when amfi_category is absent
    expect(
      classifyMarketCap(
        { market_cap_inr: 106300 * 1e7 },
        DEFAULT_MARKET_CAP_SETTINGS
      )
    ).toBe('Large Cap');
    expect(
      classifyMarketCap(
        { market_cap_inr: 50000 * 1e7 },
        DEFAULT_MARKET_CAP_SETTINGS
      )
    ).toBe('Mid Cap');
    expect(
      classifyMarketCap(
        { market_cap_inr: 12000 * 1e7 },
        DEFAULT_MARKET_CAP_SETTINGS
      )
    ).toBe('Small Cap');

    // Unclassified when both absent or invalid
    expect(classifyMarketCap(null, DEFAULT_MARKET_CAP_SETTINGS)).toBe(
      'Unclassified'
    );
    expect(
      classifyMarketCap({ market_cap_inr: 0 }, DEFAULT_MARKET_CAP_SETTINGS)
    ).toBe('Unclassified');
    expect(classifySector({ sector: '   ' })).toBe('Unclassified');
    expect(classifySector({ sector: 'Financial Services' })).toBe(
      'Financial Services'
    );
  });

  it('computes current drifted weights with Day-0 and missing/zero price fallbacks', () => {
    // Day-0 (latest === entry)
    const day0 = computeCurrentDriftedWeights([
      { symbol: 'A', weight_pct: 60, entry_price: 100, latest_price: 100 },
      { symbol: 'B', weight_pct: 40, entry_price: 200, latest_price: 200 },
    ]);
    expect(day0[0].current_weight_pct).toBeCloseTo(60, 4);
    expect(day0[1].current_weight_pct).toBeCloseTo(40, 4);

    // Drifted weights when A doubles and B stays flat: A raw = 100, B raw = 50 -> 66.67% / 33.33%
    const drifted = computeCurrentDriftedWeights([
      { symbol: 'A', weight_pct: 50, entry_price: 100, latest_price: 200 },
      { symbol: 'B', weight_pct: 50, entry_price: 100, latest_price: 100 },
    ]);
    expect(drifted[0].current_weight_pct).toBeCloseTo(66.6667, 3);
    expect(drifted[1].current_weight_pct).toBeCloseTo(33.3333, 3);

    // Zero or missing price falls back cleanly to entry weight
    const fallback = computeCurrentDriftedWeights([
      { symbol: 'A', weight_pct: 50, entry_price: 0, latest_price: 120 },
      { symbol: 'B', weight_pct: 50, entry_price: 100, latest_price: 0 },
    ]);
    expect(fallback[0].current_weight_pct).toBeCloseTo(50, 4);
    expect(fallback[1].current_weight_pct).toBeCloseTo(50, 4);
  });

  it('builds market-cap and sector composition hiding Unclassified cap bucket when zero', () => {
    const comp = buildPortfolioComposition(
      [
        {
          symbol: 'HDFCBANK',
          weight_pct: 50,
          entry_price: 1000,
          latest_price: 1200,
          sector: 'Financial Services',
          amfi_category: 'Large Cap',
          amfi_period: 'Jul-Dec 2026',
        },
        {
          symbol: 'CDSL',
          weight_pct: 50,
          entry_price: 1000,
          latest_price: 800,
          sector: 'Financial Services',
          market_cap_inr: 25000 * 1e7,
        },
      ],
      DEFAULT_MARKET_CAP_SETTINGS
    );

    expect(comp.classification_label).toBe(
      'AMFI Jul-Dec 2026 + Yahoo spot (AMFI Jul 2026 cutoffs)'
    );
    expect(comp.market_cap_buckets.map((b) => b.label)).toEqual([
      'Large Cap',
      'Mid Cap',
      'Small Cap',
    ]);
    expect(comp.market_cap_buckets[0].weight_pct).toBeCloseTo(60, 1);
    expect(comp.market_cap_buckets[2].weight_pct).toBeCloseTo(40, 1);
    expect(comp.sector_buckets[0]).toMatchObject({
      label: 'Financial Services',
      weight_pct: 100,
      count: 2,
    });

    // 100% AMFI-backed
    const allAmfi = buildPortfolioComposition(
      [
        {
          symbol: 'HDFCBANK',
          weight_pct: 100,
          entry_price: 1000,
          latest_price: 1050,
          amfi_category: 'Large Cap',
          amfi_period: 'AMFI Jul-Dec 2026',
        },
      ],
      DEFAULT_MARKET_CAP_SETTINGS
    );
    expect(allAmfi.classification_label).toBe('AMFI Jul-Dec 2026');

    // 0% AMFI-backed (pure Yahoo spot fallback)
    const allYahoo = buildPortfolioComposition(
      [
        {
          symbol: 'CDSL',
          weight_pct: 100,
          entry_price: 1000,
          latest_price: 1020,
          market_cap_inr: 25000 * 1e7,
        },
      ],
      DEFAULT_MARKET_CAP_SETTINGS
    );
    expect(allYahoo.classification_label).toBe(
      'Yahoo spot (AMFI Jul 2026 cutoffs)'
    );
  });

  it('normalizes AMFI period labels without double prefix and parses AMFI Excel headers including richText and formula errors', async () => {
    expect(formatAmfiPeriodLabel('AMFI Jul-Dec 2026')).toBe('AMFI Jul-Dec 2026');
    expect(formatAmfiPeriodLabel('Jul-Dec 2026')).toBe('AMFI Jul-Dec 2026');
    expect(formatAmfiPeriodLabel('AMFI')).toBe('AMFI Official List');
    expect(formatAmfiPeriodLabel('')).toBe('AMFI Official List');
    expect(
      pickMostFrequentAmfiPeriod(['Jan-Jun 2026', 'Jul-Dec 2026', 'Jul-Dec 2026'])
    ).toBe('Jul-Dec 2026');

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('AMFI');
    ws.addRow(['AMFI Semi-Annual Categorization']);
    ws.addRow([
      'Sr. No.',
      'NSE Symbol',
      'Average of All Exchanges (Rs. Cr.)',
      'SEBI Categorization',
    ]);
    ws.addRow([
      1,
      { richText: [{ text: 'HDFC' }, { text: 'BANK' }] },
      1250000,
      'Large Cap',
    ]);
    ws.addRow([2, 'CDSL', 25000, 'Small Cap']);
    ws.addRow([3, 'BADERR', { error: '#N/A' }, 'Mid Cap']);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());

    const parsed = await parseAmfiUploadBuffer(buf, 'amfi_jul_dec_2026.xlsx');
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toMatchObject({
      symbol: 'HDFCBANK',
      amfi_category: 'Large Cap',
      avg_mcap_cr: 1250000,
    });
    expect(parsed.rows[2]).toMatchObject({
      symbol: 'BADERR',
      avg_mcap_cr: null,
    });
    expect(parsed.suggested_large_cap_cutoff_cr).toBe(1250000);
  });
});
