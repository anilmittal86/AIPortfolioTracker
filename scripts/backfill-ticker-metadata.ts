import { config as loadEnv } from 'dotenv';

loadEnv({ path: '.env.local' });
loadEnv();

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const force = args.has('--force');

  const { getDb, getSqlClient } = await import('../src/db');
  const { syncTickerMetadata } = await import('../src/lib/market-data/metadata');

  const db = getDb();
  try {
    console.log(
      `Running ticker metadata backfill (${apply ? 'APPLY' : 'DRY-RUN'}${force ? ', force' : ''})...`
    );

    const res = await syncTickerMetadata(db, undefined, {
      force,
      dryRun: !apply,
    });

    const total = res.coverage.total_symbols;
    const pct = (n: number) =>
      total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '0.0%';

    console.log('\n=== Ticker Metadata Coverage ===');
    console.log(`Mode:                ${apply ? 'APPLY (written to Postgres)' : 'DRY-RUN (no DB writes)'}`);
    console.log(`Distinct symbols:    ${total}`);
    console.log(`Market caps fetched: ${res.marketCapsUpdated}`);
    console.log(`Profiles fetched:    ${res.profilesUpdated}`);
    console.log(`Failed lookups:      ${res.failedSymbols.length}`);
    console.log(`Large Cap:           ${res.coverage.large_cap_count} (${pct(res.coverage.large_cap_count)})`);
    console.log(`Mid Cap:             ${res.coverage.mid_cap_count} (${pct(res.coverage.mid_cap_count)})`);
    console.log(`Small Cap:           ${res.coverage.small_cap_count} (${pct(res.coverage.small_cap_count)})`);
    console.log(`Unclassified Cap:    ${res.coverage.unclassified_cap_count} (${pct(res.coverage.unclassified_cap_count)})`);
    console.log(`With Sector:         ${res.coverage.with_sector_count} (${pct(res.coverage.with_sector_count)})`);
    console.log(`AMFI-backed:         ${res.coverage.amfi_backed_count} (${pct(res.coverage.amfi_backed_count)})`);

    if (res.failedSymbols.length > 0) {
      console.log(`Sample failed:       ${res.failedSymbols.slice(0, 15).join(', ')}`);
    }
  } finally {
    await getSqlClient().end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
