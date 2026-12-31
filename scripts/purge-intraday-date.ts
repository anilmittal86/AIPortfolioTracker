import { config as loadEnv } from 'dotenv';
import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/db/schema';
import {
  dailyPrices,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
} from '../src/db/schema';
import { computeDailyNavSeries } from '../src/lib/analytics/nav';
import { NIFTY_500_BENCHMARK } from '../src/lib/benchmarks';

loadEnv({ path: '.env.local' });
loadEnv();

interface CliArgs {
  date: string;
  apply: boolean;
  force: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  let date = '';
  let apply = false;
  let dryRun = false;
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--date') {
      date = argv[i + 1] ?? '';
      i++;
    } else if (arg.startsWith('--date=')) {
      date = arg.slice('--date='.length);
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--force') {
      force = true;
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(
      'Usage: npx tsx scripts/purge-intraday-date.ts --date YYYY-MM-DD [--dry-run | --apply] [--force]'
    );
  }
  if (apply && dryRun) {
    throw new Error('Pass either --dry-run or --apply, not both.');
  }

  return { date, apply, force };
}

async function main() {
  const { date, apply, force } = parseArgs(process.argv.slice(2));
  const url =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL_UNPOOLED or DATABASE_URL is required.');
  }

  const client = postgres(url, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    const [priceRows, navRows, t0Conflicts] = await Promise.all([
      db
        .select({
          yf_ticker: dailyPrices.yf_ticker,
          adj_close: dailyPrices.adj_close,
        })
        .from(dailyPrices)
        .where(eq(dailyPrices.trade_date, date))
        .orderBy(asc(dailyPrices.yf_ticker)),
      db
        .select({
          portfolio_id: portfolioNavHistory.portfolio_id,
          nav: portfolioNavHistory.nav,
          benchmark_nav: portfolioNavHistory.benchmark_nav,
        })
        .from(portfolioNavHistory)
        .where(eq(portfolioNavHistory.trade_date, date)),
      db
        .select({
          id: portfolios.id,
          slug: portfolios.slug,
          title: portfolios.title,
          t0_price_date: portfolios.t0_price_date,
        })
        .from(portfolios)
        .where(eq(portfolios.t0_price_date, date)),
    ]);

    const hasBenchmarkBar = priceRows.some(
      (r) => r.yf_ticker === NIFTY_500_BENCHMARK.yfTicker
    );
    const matchedTickers = new Set(priceRows.map((r) => r.yf_ticker));

    console.log(`Target trade_date: ${date}`);
    console.log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN'}${force ? ' (--force)' : ''}`);
    console.log(`daily_prices rows matching ${date}: ${priceRows.length} (benchmark ${NIFTY_500_BENCHMARK.yfTicker} present: ${hasBenchmarkBar ? 'yes' : 'no'})`);
    if (priceRows.length > 0) {
      const sample = priceRows.slice(0, 15).map((r) => r.yf_ticker).join(', ');
      const suffix = priceRows.length > 15 ? ` ... (+${priceRows.length - 15} more)` : '';
      console.log(`Tickers sample: ${sample}${suffix}`);
    }
    console.log(`portfolio_nav_history rows matching ${date}: ${navRows.length}`);
    console.log(`portfolios locked with t0_price_date = ${date}: ${t0Conflicts.length}`);
    for (const p of t0Conflicts) {
      console.log(`  - ${p.slug} ("${p.title}")`);
    }

    if (t0Conflicts.length > 0 && !force) {
      console.error(
        `Refusing to purge daily_prices for ${date}: ${t0Conflicts.length} portfolio(s) have t0_price_date = ${date}. Re-run with --force only if you intend to override.`
      );
      if (apply) {
        process.exitCode = 1;
      }
      return;
    }

    if (!apply) {
      console.log('Dry run complete. No database changes made.');
      return;
    }

    const recomputedCount = await db.transaction(async (tx) => {
      const allPortfolios = await tx.select().from(portfolios);
      const allHoldings = await tx.select().from(portfolioHoldings);

      const holdingsByPortfolio = new Map<string, typeof allHoldings>();
      for (const h of allHoldings) {
        const list = holdingsByPortfolio.get(h.portfolio_id) ?? [];
        list.push(h);
        holdingsByPortfolio.set(h.portfolio_id, list);
      }

      const navAffectedIds = new Set(navRows.map((r) => r.portfolio_id));
      const affectedPortfolios = allPortfolios.filter((p) => {
        if (navAffectedIds.has(p.id)) return true;
        if (String(p.t0_price_date).slice(0, 10) > date) return false;
        const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
        if (hasBenchmarkBar) return true;
        return pHoldings.some((h) => matchedTickers.has(h.yf_ticker));
      });

      await tx.delete(dailyPrices).where(eq(dailyPrices.trade_date, date));
      await tx
        .delete(portfolioNavHistory)
        .where(eq(portfolioNavHistory.trade_date, date));

      if (affectedPortfolios.length === 0) {
        return 0;
      }

      let earliestT0 = String(affectedPortfolios[0].t0_price_date).slice(0, 10);
      const neededTickers = new Set<string>([NIFTY_500_BENCHMARK.yfTicker]);
      for (const p of affectedPortfolios) {
        const t0 = String(p.t0_price_date).slice(0, 10);
        if (t0 < earliestT0) earliestT0 = t0;
        neededTickers.add(p.benchmark_symbol);
        for (const h of holdingsByPortfolio.get(p.id) ?? []) {
          neededTickers.add(h.yf_ticker);
        }
      }

      const priceHistoryRows = await tx
        .select({
          yf_ticker: dailyPrices.yf_ticker,
          trade_date: dailyPrices.trade_date,
          adj_close: dailyPrices.adj_close,
        })
        .from(dailyPrices)
        .where(
          and(
            inArray(dailyPrices.yf_ticker, Array.from(neededTickers)),
            gte(dailyPrices.trade_date, earliestT0)
          )
        )
        .orderBy(asc(dailyPrices.trade_date));

      const pricesByTicker = new Map<string, Map<string, number>>();
      for (const r of priceHistoryRows) {
        let series = pricesByTicker.get(r.yf_ticker);
        if (!series) {
          series = new Map<string, number>();
          pricesByTicker.set(r.yf_ticker, series);
        }
        series.set(String(r.trade_date).slice(0, 10), Number(r.adj_close));
      }

      let recomputed = 0;
      for (const p of affectedPortfolios) {
        const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
        if (pHoldings.length === 0) continue;
        const t0Date = String(p.t0_price_date).slice(0, 10);

        const navResult = computeDailyNavSeries({
          t0Date,
          holdings: pHoldings.map((h) => ({
            symbol: h.symbol,
            yf_ticker: h.yf_ticker,
            weight_pct: Number(h.weight_pct),
            entry_price: Number(h.entry_price),
            units: Number(h.units),
          })),
          benchmarkTicker: p.benchmark_symbol,
          pricesByTicker,
        });

        await tx
          .delete(portfolioNavHistory)
          .where(eq(portfolioNavHistory.portfolio_id, p.id));

        for (let i = 0; i < navResult.series.length; i += 500) {
          const chunk = navResult.series.slice(i, i + 500);
          await tx
            .insert(portfolioNavHistory)
            .values(
              chunk.map((pt) => ({
                portfolio_id: p.id,
                trade_date: pt.trade_date,
                nav: pt.nav.toFixed(4),
                benchmark_nav: pt.benchmark_nav.toFixed(4),
              }))
            )
            .onConflictDoUpdate({
              target: [
                portfolioNavHistory.portfolio_id,
                portfolioNavHistory.trade_date,
              ],
              set: {
                nav: sql`excluded.nav`,
                benchmark_nav: sql`excluded.benchmark_nav`,
              },
            });
        }
        recomputed++;
      }

      return recomputed;
    });

    console.log(
      `Purged ${date}: deleted ${priceRows.length} daily_prices row(s) and ${navRows.length} portfolio_nav_history row(s); recomputed ${recomputedCount} portfolio(s).`
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
