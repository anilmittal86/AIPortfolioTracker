import { config as loadEnv } from 'dotenv';
import { eq, sql } from 'drizzle-orm';

loadEnv({ path: '.env.local' });
loadEnv();
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { getDb } from '@/db';
import {
  buildBenchmarkUniverse,
  STARTER_EQUITIES,
  type EquityUniverseSpec,
} from '@/db/nse-universe';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  nseSymbols,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
} from '@/db/schema';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGaussian(seedLabel: string): () => number {
  const rand = mulberry32(hashSeed(seedLabel));
  return () => {
    const u1 = Math.max(rand(), 1e-12);
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

export function getTodayIstIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const FIXED_NSE_HOLIDAYS = new Set([
  '01-26',
  '05-01',
  '08-15',
  '10-02',
  '12-25',
]);

function isTradingDay(isoDate: string): boolean {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !FIXED_NSE_HOLIDAYS.has(isoDate.slice(5));
}

function generateTradingCalendar(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (isTradingDay(cursor)) dates.push(cursor);
    cursor = addCalendarDays(cursor, 1);
  }
  return dates;
}

function nearestOnOrAfter(dates: string[], target: string): string {
  for (const d of dates) {
    if (d >= target) return d;
  }
  return dates[dates.length - 1];
}

function generateDeterministicPrices(
  referenceDate: string
): { tradingDays: string[]; prices: Map<string, Map<string, number>> } {
  const startDate = addCalendarDays(referenceDate, -430);
  const tradingDays = generateTradingCalendar(startDate, referenceDate);
  const benchmarks = buildBenchmarkUniverse();

  const mktGen = createGaussian('NSE_MARKET_FACTOR_V1');
  const smGen = createGaussian('NSE_SMALLCAP_FACTOR_V1');
  const sectorGens = new Map<string, () => number>();

  for (const eq of STARTER_EQUITIES) {
    if (!sectorGens.has(eq.sector)) {
      sectorGens.set(eq.sector, createGaussian(`SECTOR_${eq.sector}`));
    }
  }

  const mktReturns: number[] = [];
  const smReturns: number[] = [];
  const sectorReturns = new Map<string, number[]>();
  for (const sector of sectorGens.keys()) sectorReturns.set(sector, []);

  const dt = 1 / 252;
  const sqrtDt = Math.sqrt(dt);

  for (let i = 0; i < tradingDays.length; i++) {
    const regime = Math.sin((i / tradingDays.length) * Math.PI * 3.2) * 0.00045;
    mktReturns.push(0.00048 + regime + 0.0085 * mktGen());
    smReturns.push(0.00018 + 0.0055 * smGen());
    for (const [sector, gen] of sectorGens.entries()) {
      sectorReturns.get(sector)!.push(0.0045 * gen());
    }
  }

  const prices = new Map<string, Map<string, number>>();

  for (const b of benchmarks) {
    const gen = createGaussian(`BENCH_${b.yf_ticker}`);
    const series = new Map<string, number>();
    let px = b.base_price;

    for (let i = 0; i < tradingDays.length; i++) {
      const day = tradingDays[i];
      if (i === 0) {
        series.set(day, roundTo(px, 2));
        continue;
      }
      const size = b.yf_ticker.includes('SMALLCAP')
        ? smReturns[i]
        : b.yf_ticker.includes('MID150')
          ? 0.25 * smReturns[i]
          : 0;
      const ret = b.beta * mktReturns[i] + size + 0.0018 * gen();
      px = Math.max(50, px * Math.exp(ret));
      series.set(day, roundTo(px, 2));
    }
    prices.set(b.yf_ticker, series);
  }

  for (const eq of STARTER_EQUITIES) {
    const gen = createGaussian(`STOCK_${eq.yf_ticker}`);
    const series = new Map<string, number>();
    let px = eq.base_price;

    for (let i = 0; i < tradingDays.length; i++) {
      const day = tradingDays[i];
      if (i === 0) {
        series.set(day, roundTo(px, 2));
        continue;
      }
      const alphaDaily = (eq.annual_drift - 0.135) * dt;
      const size =
        eq.tier === 'SMALL'
          ? 0.85 * smReturns[i]
          : eq.tier === 'MID'
            ? 0.35 * smReturns[i]
            : 0;
      const idio = eq.annual_vol * 0.68 * sqrtDt * gen();
      const raw =
        alphaDaily +
        eq.beta * mktReturns[i] +
        size +
        0.55 * sectorReturns.get(eq.sector)![i] +
        idio;
      const clamped = Math.max(-0.09, Math.min(0.09, raw));
      px = Math.max(5, px * Math.exp(clamped));
      series.set(day, roundTo(px, 2));
    }
    prices.set(eq.yf_ticker, series);
  }

  return { tradingDays, prices };
}

interface DemoSpec {
  id: string;
  slug: string;
  title: string;
  prompt_text: string;
  model_id: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: 'api_web_search' | 'api_grounded_csv' | 'manual_import';
  target_universe: string;
  benchmark_symbol: string;
  days_ago_target: number;
  holdings: Array<{ symbol: string; weight_pct: number; rationale: string }>;
}

function buildDemoSpecs(): DemoSpec[] {
  const smallcap20: DemoSpec['holdings'] = [
    { symbol: 'CDSL', weight_pct: 6.5, rationale: 'Debt-free monopoly depository scaling retail demat penetration and margins.' },
    { symbol: 'MCX', weight_pct: 6.5, rationale: 'Net-cash commodity exchange capturing options volume operating leverage.' },
    { symbol: 'ANGELONE', weight_pct: 6.5, rationale: 'Asset-light digital brokerage compounding active clients and return on equity.' },
    { symbol: 'IEX', weight_pct: 6.5, rationale: 'Zero-debt power exchange sustaining superior EBITDA margins and cash yield.' },
    { symbol: 'DATAPATTNS', weight_pct: 6.5, rationale: 'Cash-rich defense electronics firm executing indigenous radar order book.' },
    { symbol: 'CYIENT', weight_pct: 5.5, rationale: 'Net-cash ER&D services specialist expanding aerospace engineering margins.' },
    { symbol: 'AFFLE', weight_pct: 5.5, rationale: 'Debt-free ad-tech platform scaling CPCU conversions across mobile markets.' },
    { symbol: 'GRANULES', weight_pct: 5.5, rationale: 'Low-leverage pharma manufacturer expanding integrated formulation share.' },
    { symbol: 'NATCOPHARM', weight_pct: 5.5, rationale: 'Net-cash specialty generics exporter generating high oncology free cash flow.' },
    { symbol: 'LALPATHLAB', weight_pct: 5.5, rationale: 'Debt-free diagnostics leader expanding tier-2 volumes and margin profile.' },
    { symbol: 'METROPOLIS', weight_pct: 4.0, rationale: 'Asset-light pathology network improving specialty test mix and cash flow.' },
    { symbol: 'SONATSOFTW', weight_pct: 4.0, rationale: 'Low-debt digital engineering firm scaling Microsoft cloud modernization.' },
    { symbol: 'ZENSARTECH', weight_pct: 4.0, rationale: 'Net-cash IT firm expanding operating margins via disciplined deal mix.' },
    { symbol: 'BSOFT', weight_pct: 4.0, rationale: 'Zero-debt enterprise ERP specialist posting resilient free cash conversion.' },
    { symbol: 'CERA', weight_pct: 4.0, rationale: 'Debt-free sanitaryware brand capturing premium housing replacement demand.' },
    { symbol: 'FINPIPE', weight_pct: 4.0, rationale: 'Net-cash PVC pipe maker compounding plumbing and agri margin spreads.' },
    { symbol: 'CENTURYPLY', weight_pct: 4.0, rationale: 'Low-leverage wood panel leader scaling MDF capacity with strong ROCE.' },
    { symbol: 'CASTROLIND', weight_pct: 4.0, rationale: 'Zero-debt lubricant franchise sustaining high ROE and cash payouts.' },
    { symbol: 'CARBORUNIV', weight_pct: 4.0, rationale: 'Conservative balance sheet industrial abrasives exporter with steady growth.' },
    { symbol: 'GRINDWELL', weight_pct: 4.0, rationale: 'Debt-free precision abrasives leader compounding performance plastics.' },
  ];

  const nifty500Fii100: DemoSpec['holdings'] = STARTER_EQUITIES.slice(0, 100).map(
    (eq, idx) => ({
      symbol: eq.symbol,
      weight_pct: idx < 20 ? 1.4 : idx < 50 ? 1.1 : 0.78,
      rationale: `Sustained FII stake accumulation backed by ${eq.sector.toLowerCase()} earnings visibility.`,
    })
  );

  const lowRisk30: Array<{ symbol: string; rationale: string }> = [
    { symbol: 'TCS', rationale: 'Cash-generative IT bellwether offering resilient margins and low beta.' },
    { symbol: 'INFY', rationale: 'Strong free cash payout and diversified cloud backlog limit downside.' },
    { symbol: 'HCLTECH', rationale: 'Recurring software contracts anchor steady mid-teens compounding.' },
    { symbol: 'HDFCBANK', rationale: 'Dominant deposit franchise normalizing return ratios with low credit cost.' },
    { symbol: 'ICICIBANK', rationale: 'Consistent ROA execution backed by granular retail underwriting discipline.' },
    { symbol: 'KOTAKBANK', rationale: 'High capital adequacy and conservative underwriting cushion cyclical swings.' },
    { symbol: 'ITC', rationale: 'Defensive FMCG core driving predictable dividend and earnings growth.' },
    { symbol: 'HINDUNILVR', rationale: 'Category-leading staples portfolio offering low volatility and high ROCE.' },
    { symbol: 'NESTLEIND', rationale: 'Pricing-power packaged food leader delivering superior capital efficiency.' },
    { symbol: 'BRITANNIA', rationale: 'Distribution moat in biscuits sustains steady operating margin compounding.' },
    { symbol: 'COLPAL', rationale: 'Debt-free oral care franchise generating resilient cash flow and margins.' },
    { symbol: 'MARICO', rationale: 'Core hair oil stability paired with expanding high-margin foods mix.' },
    { symbol: 'DABUR', rationale: 'Rural recovery and healthcare moat underpin defensive volume growth.' },
    { symbol: 'PIDILITIND', rationale: 'Near-monopoly adhesive pricing power protects gross margins across cycles.' },
    { symbol: 'ASIANPAINT', rationale: 'Scale distribution moat in coatings sustains steady cash generation.' },
    { symbol: 'TITAN', rationale: 'Formalization tailwinds in organized jewelry drive durable compounding.' },
    { symbol: 'SUNPHARMA', rationale: 'Specialty dermatology portfolio dampens domestic regulatory volatility.' },
    { symbol: 'CIPLA', rationale: 'Respiratory inhaler franchise and India branded base provide steady growth.' },
    { symbol: 'DRREDDY', rationale: 'Diversified specialty pipeline paired with net-cash balance sheet.' },
    { symbol: 'TORNTPHARM', rationale: 'High-margin chronic domestic therapy mix delivers predictable cash flows.' },
    { symbol: 'DIVISLAB', rationale: 'Backward-integrated API moat supports high EBITDA margin stability.' },
    { symbol: 'BHARTIARTL', rationale: 'Tariff repair and deleveraging accelerate free cash flow visibility.' },
    { symbol: 'POWERGRID', rationale: 'Regulated transmission ROE model delivers bond-like earnings stability.' },
    { symbol: 'NTPC', rationale: 'Regulated generation base plus renewables expansion secures cash flows.' },
    { symbol: 'LT', rationale: 'Diversified domestic and global infra order book provides visibility.' },
    { symbol: 'SIEMENS', rationale: 'Grid automation capex cycle supports high-ROCE industrial compounding.' },
    { symbol: 'ABB', rationale: 'Electrification demand sustains debt-free industrial earnings growth.' },
    { symbol: 'CUMMINSIND', rationale: 'Data-center backup power demand drives high-margin export growth.' },
    { symbol: 'ULTRACEMCO', rationale: 'Pan-India cement leadership captures infra demand with strong balance sheet.' },
    { symbol: 'DMART', rationale: 'Everyday low-cost retail model compounds store productivity conservatively.' },
  ];

  const nifty250LowRisk30: DemoSpec['holdings'] = lowRisk30.map((item, idx) => ({
    symbol: item.symbol,
    weight_pct: idx < 10 ? 4.5 : idx < 20 ? 3.25 : 2.25,
    rationale: item.rationale,
  }));

  return [
    {
      id: '11111111-1111-4111-8111-111111111101',
      slug: 'smallcap-quality-20-gemini-4-neon',
      title: 'Smallcap Low-Debt High-Growth 20',
      prompt_text:
        'Find 20 smallcap companies which have low debt, high growth and high profits.',
      model_id: 'gemini-4-neon',
      model_provider: 'google',
      web_search_enabled: true,
      generation_mode: 'api_web_search',
      target_universe: 'NIFTY SMALLCAP 250',
      benchmark_symbol: 'HDFCSML250.NS',
      days_ago_target: 400,
      holdings: smallcap20,
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      slug: 'nifty500-fii-buying-100-claude-fable-5-2',
      title: 'Nifty 500 Highest FII Buying 100',
      prompt_text:
        'Find 100 companies out of Nifty 500 which have the highest FII buying.',
      model_id: 'claude-fable-5-2',
      model_provider: 'anthropic',
      web_search_enabled: true,
      generation_mode: 'api_web_search',
      target_universe: 'NIFTY 500',
      benchmark_symbol: '^CRSLDX',
      days_ago_target: 405,
      holdings: nifty500Fii100,
    },
    {
      id: '33333333-3333-4333-8333-333333333303',
      slug: 'nifty250-low-risk-15pct-gemini-4-neon',
      title: 'Nifty Top 250 Low-Risk 15% Return 30',
      prompt_text:
        'Find 30 companies which can generate 15% return with minimal risk out of Nifty top 250 companies.',
      model_id: 'gemini-4-neon',
      model_provider: 'google',
      web_search_enabled: true,
      generation_mode: 'api_web_search',
      target_universe: 'NIFTY 200',
      benchmark_symbol: '^CNX200',
      days_ago_target: 395,
      holdings: nifty250LowRisk30,
    },
  ];
}

async function insertBatched<T>(
  rows: T[],
  batchSize: number,
  fn: (batch: T[]) => Promise<void>
): Promise<void> {
  for (let i = 0; i < rows.length; i += batchSize) {
    await fn(rows.slice(i, i + batchSize));
  }
}

export async function seedDatabase(
  database: AnyPgDb,
  options?: { referenceDate?: string }
): Promise<{
  equities: number;
  benchmarks: number;
  prices: number;
  portfolios: number;
}> {
  const referenceDate =
    options?.referenceDate ??
    process.env.SEED_REFERENCE_DATE?.trim() ??
    getTodayIstIso();

  const { tradingDays, prices } = generateDeterministicPrices(referenceDate);
  const benchmarks = buildBenchmarkUniverse();
  const equityBySymbol = new Map<string, EquityUniverseSpec>(
    STARTER_EQUITIES.map((e) => [e.symbol, e])
  );

  // Clean existing demo portfolios for deterministic idempotency
  await database.delete(portfolios).where(eq(portfolios.is_demo_seed, true));

  // Upsert NSE equity & benchmark symbol master in a single multi-row upsert
  const allSymbolRows = [
    ...STARTER_EQUITIES.map((eqSpec) => ({
      symbol: eqSpec.symbol,
      yf_ticker: eqSpec.yf_ticker,
      company_name: eqSpec.company_name,
      isin: null,
      index_membership: eqSpec.index_membership,
      sector: eqSpec.sector,
      is_active: true,
    })),
    ...benchmarks.map((bSpec) => ({
      symbol: bSpec.symbol,
      yf_ticker: bSpec.yf_ticker,
      company_name: bSpec.company_name,
      isin: null,
      index_membership: bSpec.index_membership,
      sector: bSpec.sector,
      is_active: true,
    })),
  ];

  await insertBatched(allSymbolRows, 200, async (batch) => {
    await database
      .insert(nseSymbols)
      .values(batch)
      .onConflictDoUpdate({
        target: nseSymbols.symbol,
        set: {
          yf_ticker: sql`excluded.yf_ticker`,
          company_name: sql`excluded.company_name`,
          index_membership: sql`excluded.index_membership`,
          sector: sql`excluded.sector`,
          is_active: sql`excluded.is_active`,
        },
      });
  });

  // Upsert 14 months of daily prices in safe Postgres batches
  const priceRows: Array<{
    yf_ticker: string;
    trade_date: string;
    adj_close: string;
  }> = [];
  for (const [yf_ticker, series] of prices.entries()) {
    for (const [trade_date, adj_close] of series.entries()) {
      priceRows.push({
        yf_ticker,
        trade_date,
        adj_close: adj_close.toFixed(4),
      });
    }
  }

  await insertBatched(priceRows, 2500, async (batch) => {
    await database.insert(dailyPrices).values(batch).onConflictDoNothing();
  });

  // Insert 3 demo portfolios with exact T0 unit allocation and rebased Base-100 NAV series
  const specs = buildDemoSpecs();
  const initialCapital = 1_000_000;

  for (const spec of specs) {
    const weightSum = spec.holdings.reduce((acc, h) => acc + h.weight_pct, 0);
    if (Math.abs(weightSum - 100) > 0.01) {
      throw new Error(
        `Seed portfolio ${spec.slug} weight sum ${weightSum.toFixed(4)} != 100.00`
      );
    }

    const t0Target = addCalendarDays(referenceDate, -spec.days_ago_target);
    const t0Date = nearestOnOrAfter(tradingDays, t0Target);

    await database.insert(portfolios).values({
      id: spec.id,
      slug: spec.slug,
      title: spec.title,
      prompt_text: spec.prompt_text,
      model_id: spec.model_id,
      model_provider: spec.model_provider,
      web_search_enabled: spec.web_search_enabled,
      generation_mode: spec.generation_mode,
      target_universe: spec.target_universe,
      benchmark_symbol: spec.benchmark_symbol,
      created_at: new Date(`${t0Date}T10:00:00.000Z`),
      t0_price_date: t0Date,
      initial_capital: initialCapital.toFixed(2),
      rejected_symbols_json: [],
      out_of_universe_symbols_json: [],
      is_demo_seed: true,
    });

    const allocated: Array<{
      yf_ticker: string;
      units: number;
    }> = [];

    const holdingRows = spec.holdings.map((h) => {
      const eq = equityBySymbol.get(h.symbol);
      if (!eq) throw new Error(`Missing equity ${h.symbol} in STARTER_EQUITIES`);
      const entryPrice = prices.get(eq.yf_ticker)?.get(t0Date);
      if (!entryPrice) {
        throw new Error(`Missing T0 price for ${eq.yf_ticker} on ${t0Date}`);
      }
      const units = roundTo(
        (initialCapital * (h.weight_pct / 100)) / entryPrice,
        6
      );
      allocated.push({ yf_ticker: eq.yf_ticker, units });
      return {
        portfolio_id: spec.id,
        symbol: eq.symbol,
        yf_ticker: eq.yf_ticker,
        company_name: eq.company_name,
        weight_pct: h.weight_pct.toFixed(4),
        entry_price: entryPrice.toFixed(4),
        units: units.toFixed(6),
        rationale: h.rationale,
      };
    });

    await insertBatched(holdingRows, 100, async (batch) => {
      await database.insert(portfolioHoldings).values(batch);
    });

    const benchSeries = prices.get(spec.benchmark_symbol);
    const benchT0 = benchSeries?.get(t0Date);
    if (!benchSeries || !benchT0) {
      throw new Error(
        `Missing benchmark ${spec.benchmark_symbol} T0 price on ${t0Date}`
      );
    }

    const navRows = tradingDays
      .filter((day) => day >= t0Date)
      .map((day) => {
        let totalCap = 0;
        for (const item of allocated) {
          const px = prices.get(item.yf_ticker)?.get(day);
          if (px === undefined) {
            throw new Error(`Missing price for ${item.yf_ticker} on ${day}`);
          }
          totalCap += item.units * px;
        }
        const benchPx = benchSeries.get(day)!;
        return {
          portfolio_id: spec.id,
          trade_date: day,
          nav: roundTo((totalCap / initialCapital) * 100, 4).toFixed(4),
          benchmark_nav: roundTo((benchPx / benchT0) * 100, 4).toFixed(4),
        };
      });

    await insertBatched(navRows, 500, async (batch) => {
      await database.insert(portfolioNavHistory).values(batch);
    });
  }

  return {
    equities: STARTER_EQUITIES.length,
    benchmarks: benchmarks.length,
    prices: priceRows.length,
    portfolios: specs.length,
  };
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, '/').endsWith('scripts/seed.ts');

if (isCli) {
  const db = getDb();
  seedDatabase(db)
    .then((res) => {
      console.log(
        `Seeded PostgreSQL: ${res.equities} equities, ${res.benchmarks} benchmarks, ${res.prices} daily prices, ${res.portfolios} demo portfolios.`
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
