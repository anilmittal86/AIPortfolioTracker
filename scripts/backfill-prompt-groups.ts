import { config as loadEnv } from 'dotenv';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/db/schema';
import { portfolioHoldings, portfolios, promptGroups } from '../src/db/schema';
import {
  buildPromptGroupBackfillPlan,
  type PlannedPromptGroup,
  type PortfolioForBackfill,
} from '../src/lib/prompt-groups/backfill-rules';
import { computeGroupDateStats } from '../src/lib/prompt-groups/helpers';
import { formatDisplayModelName } from '../src/lib/llm/display';

loadEnv({ path: '.env.local' });
loadEnv();

interface RunBackfillOptions {
  apply: boolean;
}

function formatPlanTable(plan: readonly PlannedPromptGroup[]): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(`Proposed Prompt Groups (${plan.length} groups, ${plan.reduce((s, g) => s + g.portfolios.length, 0)} portfolios):`);
  lines.push('='.repeat(110));

  for (const g of plan) {
    const dateStats = computeGroupDateStats(
      g.portfolios.map((p) => p.t0_price_date)
    );
    const mixedFlag = dateStats.hasMixedStartDates ? ' | MIXED START DATES' : '';
    const polarityFlag =
      g.polarity === 'bearish_watchlist' ? ' | BEARISH WATCHLIST' : '';
    lines.push(
      `[GROUP] ${g.display_title} (slug: ${g.slug})`
    );
    lines.push(
      `        universe=${g.universe_label ?? '—'} | target=${g.target_stock_count ?? '—'} | models=${g.portfolios.length} | polarity=${g.polarity}${mixedFlag}${polarityFlag}`
    );
    lines.push(
      `        prompt_hash=${g.prompt_hash.slice(0, 16)}… | dates=${dateStats.minStartDate ?? '—'}..${dateStats.maxStartDate ?? '—'}`
    );
    for (const p of g.portfolios) {
      lines.push(
        `          - ${formatDisplayModelName(p.model_id).padEnd(28)} | ${p.t0_price_date.slice(0, 10)} | ${String(p.stock_count).padStart(3)} stocks | "${p.title}" (raw model: ${p.model_id})`
      );
    }
    lines.push('');
  }
  lines.push('='.repeat(110));
  return lines.join('\n');
}

async function runBackfill(options: RunBackfillOptions) {
  const url =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL_UNPOOLED or DATABASE_URL is required.');
  }

  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client, { schema });

  try {
    // Check whether prompt_group_id exists yet so --dry-run works read-only even pre-migration.
    const columnCheck = await client<{ exists: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'portfolios'
          AND column_name = 'prompt_group_id'
      ) AS exists
    `;
    const hasPromptGroupCol = Boolean(columnCheck[0]?.exists);

    const rowsRaw = hasPromptGroupCol
      ? await client<
          Array<{
            id: string;
            slug: string;
            title: string;
            prompt_text: string;
            prompt_group_id: string | null;
            model_id: string;
            t0_price_date: string | Date;
            created_at: string | Date;
            stock_count: number;
          }>
        >`
          SELECT p.id, p.slug, p.title, p.prompt_text, p.prompt_group_id,
                 p.model_id, p.t0_price_date, p.created_at,
                 (SELECT COUNT(*)::int FROM portfolio_holdings h WHERE h.portfolio_id = p.id) AS stock_count
          FROM portfolios p
          ORDER BY p.created_at ASC
        `
      : await client<
          Array<{
            id: string;
            slug: string;
            title: string;
            prompt_text: string;
            model_id: string;
            t0_price_date: string | Date;
            created_at: string | Date;
            stock_count: number;
          }>
        >`
          SELECT p.id, p.slug, p.title, p.prompt_text,
                 p.model_id, p.t0_price_date, p.created_at,
                 (SELECT COUNT(*)::int FROM portfolio_holdings h WHERE h.portfolio_id = p.id) AS stock_count
          FROM portfolios p
          ORDER BY p.created_at ASC
        `;

    const normalizedRows: PortfolioForBackfill[] = rowsRaw.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      prompt_text: r.prompt_text,
      prompt_group_id: 'prompt_group_id' in r ? r.prompt_group_id : null,
      model_id: r.model_id,
      t0_price_date:
        r.t0_price_date instanceof Date
          ? r.t0_price_date.toISOString().slice(0, 10)
          : String(r.t0_price_date).slice(0, 10),
      created_at:
        r.created_at instanceof Date ? r.created_at : new Date(r.created_at),
      stock_count: Number(r.stock_count ?? 0),
    }));

    const plan = buildPromptGroupBackfillPlan(normalizedRows);
    console.log(formatPlanTable(plan));

    if (!options.apply) {
      console.log(
        `DRY RUN complete (no database writes). ${hasPromptGroupCol ? 'Schema column prompt_group_id is present.' : 'Note: prompt_group_id migration has not been applied to this database yet.'}`
      );
      console.log('Re-run with --apply once approved to persist prompt_groups and link portfolios.');
      return;
    }

    if (!hasPromptGroupCol) {
      throw new Error(
        'Cannot run --apply because portfolios.prompt_group_id does not exist yet. Run Drizzle migration first (e.g. npm run db:push).'
      );
    }

    let groupsUpserted = 0;
    let portfoliosLinked = 0;

    await db.transaction(async (tx) => {
      for (const group of plan) {
        const [existingByHash] = await tx
          .select({ id: promptGroups.id })
          .from(promptGroups)
          .where(eq(promptGroups.prompt_hash, group.prompt_hash))
          .limit(1);

        let groupId: string;
        if (existingByHash) {
          const [updated] = await tx
            .update(promptGroups)
            .set({
              display_title: group.display_title,
              universe_label: group.universe_label,
              target_stock_count: group.target_stock_count,
              polarity: group.polarity,
              updated_at: new Date(),
            })
            .where(eq(promptGroups.id, existingByHash.id))
            .returning({ id: promptGroups.id });
          groupId = updated.id;
        } else {
          const [existingBySlug] = await tx
            .select({ id: promptGroups.id })
            .from(promptGroups)
            .where(eq(promptGroups.slug, group.slug))
            .limit(1);
          if (existingBySlug) {
            const [updated] = await tx
              .update(promptGroups)
              .set({
                display_title: group.display_title,
                canonical_prompt: group.canonical_prompt,
                prompt_hash: group.prompt_hash,
                universe_label: group.universe_label,
                target_stock_count: group.target_stock_count,
                polarity: group.polarity,
                updated_at: new Date(),
              })
              .where(eq(promptGroups.id, existingBySlug.id))
              .returning({ id: promptGroups.id });
            groupId = updated.id;
          } else {
            const [inserted] = await tx
              .insert(promptGroups)
              .values({
                slug: group.slug,
                display_title: group.display_title,
                canonical_prompt: group.canonical_prompt,
                prompt_hash: group.prompt_hash,
                universe_label: group.universe_label,
                target_stock_count: group.target_stock_count,
                polarity: group.polarity,
              })
              .returning({ id: promptGroups.id });
            groupId = inserted.id;
          }
        }
        groupsUpserted++;

        for (const p of group.portfolios) {
          if (p.prompt_group_id !== groupId) {
            await tx
              .update(portfolios)
              .set({ prompt_group_id: groupId })
              .where(eq(portfolios.id, p.id));
            portfoliosLinked++;
          }
        }
      }

      // Ensure Drizzle imported references remain tree-shake-safe / sanity count
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)` })
        .from(portfolioHoldings);
      console.log(`Holdings untouched (verified total rows: ${count}).`);
    });

    console.log(
      `APPLY complete: ${groupsUpserted} prompt_groups upserted, ${portfoliosLinked} portfolios linked. Original prompt_text and model_id columns were not modified.`
    );
  } finally {
    await client.end();
  }
}

const args = new Set(process.argv.slice(2));
const applyFlag = args.has('--apply');
const dryRunFlag = args.has('--dry-run');

if (applyFlag && dryRunFlag) {
  console.error('Pass either --dry-run or --apply, not both.');
  process.exit(1);
}

runBackfill({ apply: applyFlag }).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
