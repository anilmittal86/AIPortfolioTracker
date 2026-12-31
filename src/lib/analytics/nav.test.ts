import { describe, expect, it } from 'vitest';
import {
  allocateUnitsAtT0,
  computeBenchmarkWindowReturns,
  computeDailyNavSeries,
  computeHoldingsAnalytics,
  computeHorizonMetrics,
  normalizeWeightsProRata,
  validateWeights,
} from './nav';

describe('Quantitative NAV Accounting Engine', () => {
  it('validates weights strictly within 100.00% ± 0.01% and rejects duplicates or invalid weights', () => {
    expect(
      validateWeights([
        { symbol: 'TCS', weight_pct: 50 },
        { symbol: 'INFY', weight_pct: 50 },
      ]).valid
    ).toBe(true);

    expect(
      validateWeights([
        { symbol: 'TCS', weight_pct: 50 },
        { symbol: 'INFY', weight_pct: 50.01 },
      ]).valid
    ).toBe(true);

    const tooLow = validateWeights([
      { symbol: 'TCS', weight_pct: 50 },
      { symbol: 'INFY', weight_pct: 49.98 },
    ]);
    expect(tooLow.valid).toBe(false);
    expect(tooLow.sumPct).toBe(99.98);

    const dup = validateWeights([
      { symbol: 'TCS', weight_pct: 50 },
      { symbol: 'TCS', weight_pct: 50 },
    ]);
    expect(dup.valid).toBe(false);
  });

  it('normalizes remaining weights pro-rata to exact 100.0000%', () => {
    const normalized = normalizeWeightsProRata([
      { symbol: 'CDSL', weight_pct: 40 },
      { symbol: 'MCX', weight_pct: 25 },
      { symbol: 'IEX', weight_pct: 15 },
    ]);
    const sum = normalized.reduce((acc, h) => acc + h.weight_pct, 0);
    expect(sum).toBeCloseTo(100, 4);
    expect(validateWeights(normalized).valid).toBe(true);
    expect(normalized[0].weight_pct).toBeCloseTo(50, 4);
    expect(normalized[1].weight_pct).toBeCloseTo(31.25, 4);
    expect(normalized[2].weight_pct).toBeCloseTo(18.75, 4);
  });

  it('allocates T0 units, computes Base-100 NAV, carries forward missing single-stock bars, and checks contribution identity', () => {
    const allocated = allocateUnitsAtT0([
      { symbol: 'TCS', yf_ticker: 'TCS.NS', weight_pct: 60, entry_price: 4000 },
      { symbol: 'INFY', yf_ticker: 'INFY.NS', weight_pct: 40, entry_price: 2000 },
    ]);

    expect(allocated[0].units).toBe(150); // 600,000 / 4,000
    expect(allocated[1].units).toBe(200); // 400,000 / 2,000

    const pricesByTicker = new Map<string, Map<string, number>>([
      [
        'TCS.NS',
        new Map([
          ['2026-01-01', 4000],
          ['2026-01-02', 4200],
          // 2026-01-05 missing bar -> should carry forward 4200!
          ['2026-01-06', 4400],
        ]),
      ],
      [
        'INFY.NS',
        new Map([
          ['2026-01-01', 2000],
          ['2026-01-02', 2000],
          ['2026-01-05', 2200],
          ['2026-01-06', 2100],
        ]),
      ],
      [
        '^CRSLDX',
        new Map([
          ['2026-01-01', 20000],
          ['2026-01-02', 20200],
          ['2026-01-05', 20600],
          ['2026-01-06', 20400],
        ]),
      ],
    ]);

    const navResult = computeDailyNavSeries({
      t0Date: '2026-01-01',
      holdings: allocated,
      benchmarkTicker: '^CRSLDX',
      pricesByTicker,
    });

    expect(navResult.series.length).toBe(4);
    expect(navResult.series[0].nav).toBe(100);
    expect(navResult.series[0].benchmark_nav).toBe(100);
    // Day 2: 150*4200 + 200*2000 = 630k + 400k = 1,030,000 -> 103.00
    expect(navResult.series[1].nav).toBe(103);
    // Day 3 (TCS missing): 150*4200 (carried forward) + 200*2200 = 630k + 440k = 1,070,000 -> 107.00
    expect(navResult.series[2].nav).toBe(107);
    expect(navResult.carryForwardCount).toBe(1);
    expect(navResult.carryForwardEvents[0]).toEqual({
      yf_ticker: 'TCS.NS',
      trade_date: '2026-01-05',
      carried_price: 4200,
    });
    // Day 4: 150*4400 + 200*2100 = 660k + 420k = 1,080,000 -> 108.00
    expect(navResult.series[3].nav).toBe(108);
    expect(navResult.series[3].benchmark_nav).toBe(102);

    const metrics = computeHorizonMetrics(navResult.series, '2026-01-01');
    expect(metrics.return_itd).toBe(8);
    expect(metrics.benchmark_itd).toBe(2);
    expect(metrics.alpha).toBe(6);
    expect(metrics.max_drawdown).toBe(0);

    const holdingMetrics = computeHoldingsAnalytics(
      allocated,
      pricesByTicker,
      '2026-01-06'
    );
    const totalContribution = holdingMetrics.reduce(
      (sum, h) => sum + h.contribution_pct,
      0
    );
    expect(totalContribution).toBeCloseTo(8, 2); // TCS +6%, INFY +2% = +8%
    expect(holdingMetrics[0].stock_return_pct).toBe(10);
    expect(holdingMetrics[0].contribution_pct).toBe(6);
    expect(holdingMetrics[1].stock_return_pct).toBe(5);
    expect(holdingMetrics[1].contribution_pct).toBe(2);
  });

  it('returns null for unreached horizons on young portfolios without backfilling pre-T0 data', () => {
    const youngSeries = [
      { trade_date: '2026-10-15', nav: 100, benchmark_nav: 100 },
      { trade_date: '2026-11-01', nav: 104, benchmark_nav: 102 },
      { trade_date: '2026-11-29', nav: 108, benchmark_nav: 103 }, // 45 calendar days
    ];
    const metrics = computeHorizonMetrics(youngSeries, '2026-10-15');
    expect(metrics.elapsed_days).toBe(45);
    expect(metrics.return_1m).not.toBeNull();
    // 2026-11-29 - 30d = 2026-10-30 -> nearest prior is 2026-10-15 (nav 100) => +8%
    expect(metrics.return_1m).toBe(8);
    expect(metrics.return_3m).toBeNull();
    expect(metrics.return_6m).toBeNull();
    expect(metrics.return_1y).toBeNull();
    expect(metrics.return_itd).toBe(8);
    expect(metrics.alpha).toBe(5);
  });

  it('maps 1M/3M/6M/1Y anchor dates to nearest prior trading day when calendar target falls on weekend/holiday and tracks max drawdown', () => {
    // Latest date: 2026-12-11 (Friday)
    // 1Y target: 2025-12-11 (Thursday)
    // 6M target: 2026-06-14 (Sunday) -> must map to prior trading day 2026-06-12 (Friday), NOT 2026-06-15!
    // 3M target: 2026-09-12 (Saturday) -> must map to prior trading day 2026-09-11 (Friday)
    // 1M target: 2026-11-11 (Wednesday)
    const series = [
      { trade_date: '2025-11-10', nav: 100, benchmark_nav: 100 },
      { trade_date: '2025-12-11', nav: 105, benchmark_nav: 102 },
      { trade_date: '2026-03-10', nav: 120, benchmark_nav: 110 }, // peak before drawdown
      { trade_date: '2026-04-15', nav: 102, benchmark_nav: 104 }, // -15% drawdown from 120!
      { trade_date: '2026-06-12', nav: 110, benchmark_nav: 108 }, // Friday prior to 2026-06-14
      { trade_date: '2026-06-15', nav: 115, benchmark_nav: 109 }, // Monday after 2026-06-14
      { trade_date: '2026-09-11', nav: 125, benchmark_nav: 114 }, // Friday prior to 2026-09-12
      { trade_date: '2026-09-14', nav: 130, benchmark_nav: 115 },
      { trade_date: '2026-11-11', nav: 132, benchmark_nav: 118 },
      { trade_date: '2026-12-11', nav: 138.6, benchmark_nav: 120 },
    ];

    const metrics = computeHorizonMetrics(series, '2025-11-10');
    expect(metrics.return_1y).toBeCloseTo(((138.6 / 105) - 1) * 100, 2); // +32.00%
    expect(metrics.return_6m).toBeCloseTo(((138.6 / 110) - 1) * 100, 2); // +26.00% (used June 12, not June 15)
    expect(metrics.return_3m).toBeCloseTo(((138.6 / 125) - 1) * 100, 2); // +10.88% (used Sep 11, not Sep 14)
    expect(metrics.return_1m).toBeCloseTo(((138.6 / 132) - 1) * 100, 2); // +5.00%
    expect(metrics.benchmark_1y).toBeCloseTo(((120 / 102) - 1) * 100, 2);
    expect(metrics.benchmark_6m).toBeCloseTo(((120 / 108) - 1) * 100, 2);
    expect(metrics.benchmark_3m).toBeCloseTo(((120 / 114) - 1) * 100, 2);
    expect(metrics.benchmark_1m).toBeCloseTo(((120 / 118) - 1) * 100, 2);
    expect(metrics.return_itd).toBe(38.6);
    expect(metrics.alpha).toBe(18.6);
    expect(metrics.max_drawdown).toBe(-15);

    const benchWindow = computeBenchmarkWindowReturns(
      new Map(series.map((s) => [s.trade_date, s.benchmark_nav]))
    );
    expect(benchWindow.return_1m).toBe(metrics.benchmark_1m);
    expect(benchWindow.return_1y).toBe(metrics.benchmark_1y);
    expect(benchWindow.as_of_date).toBe('2026-12-11');
  });

  it('emits t0Date anchor when first trading bar is after t0Date and guards entry_price <= 0 and first.nav <= 0', () => {
    const allocated = allocateUnitsAtT0([
      { symbol: 'TCS', yf_ticker: 'TCS.NS', weight_pct: 100, entry_price: 4000 },
    ]);
    const prices = new Map<string, Map<string, number>>([
      ['TCS.NS', new Map([['2026-01-05', 4400]])],
      [
        '^CRSLDX',
        new Map([
          ['2026-01-02', 20000],
          ['2026-01-05', 20400],
        ]),
      ],
    ]);
    const navRes = computeDailyNavSeries({
      t0Date: '2026-01-03', // weekend -> tradingDates[0] is 2026-01-05
      holdings: allocated,
      benchmarkTicker: '^CRSLDX',
      pricesByTicker: prices,
    });
    expect(navRes.series[0]).toEqual({
      trade_date: '2026-01-03',
      nav: 100,
      benchmark_nav: 100,
    });
    expect(navRes.series[1].nav).toBe(110);
    expect(navRes.series[1].benchmark_nav).toBe(102);

    const metrics = computeHorizonMetrics(navRes.series, '2026-01-03');
    expect(metrics.return_itd).toBe(10);
    expect(metrics.benchmark_itd).toBe(2);

    const zeroAnchor = computeHorizonMetrics(
      [
        { trade_date: '2026-01-03', nav: 0, benchmark_nav: 0 },
        { trade_date: '2026-01-05', nav: 105, benchmark_nav: 101 },
      ],
      '2026-01-03'
    );
    expect(zeroAnchor.return_itd).toBeNull();
    expect(zeroAnchor.benchmark_itd).toBeNull();
    expect(zeroAnchor.alpha).toBeNull();

    const zeroEntry = computeHoldingsAnalytics(
      [{ symbol: 'BAD', yf_ticker: 'BAD.NS', weight_pct: 100, entry_price: 0, units: 10 }],
      new Map([['BAD.NS', new Map([['2026-01-05', 100]])]]),
      '2026-01-05'
    );
    expect(zeroEntry[0].stock_return_pct).toBe(0);
    expect(Number.isFinite(zeroEntry[0].stock_return_pct)).toBe(true);
  });

  it('caps tradingDates at maxBenchDate so newer stock bars never create phantom alpha against stale 0.00% benchmark', () => {
    const allocated = allocateUnitsAtT0([
      { symbol: 'TCS', yf_ticker: 'TCS.NS', weight_pct: 100, entry_price: 4000 },
    ]);
    const prices = new Map<string, Map<string, number>>([
      [
        'TCS.NS',
        new Map([
          ['2026-12-30', 4000],
          ['2026-12-31', 4024], // +0.60% bar before ^CRSLDX settles
        ]),
      ],
      ['^CRSLDX', new Map([['2026-12-30', 24000]])],
    ]);

    const navRes = computeDailyNavSeries({
      t0Date: '2026-12-30',
      holdings: allocated,
      benchmarkTicker: '^CRSLDX',
      pricesByTicker: prices,
    });

    expect(navRes.series).toEqual([
      { trade_date: '2026-12-30', nav: 100, benchmark_nav: 100 },
    ]);
    const metrics = computeHorizonMetrics(navRes.series, '2026-12-30');
    expect(metrics.return_itd).toBe(0);
    expect(metrics.benchmark_itd).toBe(0);
    expect(metrics.alpha).toBe(0);
    expect(metrics.as_of_date).toBe('2026-12-30');
  });
});
