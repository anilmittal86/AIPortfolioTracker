import { config as loadEnv } from 'dotenv';
import { eq } from 'drizzle-orm';

loadEnv({ path: '.env.local' });
loadEnv();

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');

  const { getDb, getSqlClient } = await import('../src/db');
  const { generationJobs, portfolios } = await import('../src/db/schema');
  const { sanitizeMethodologyNotes, normalizeCitedSources } = await import(
    '../src/lib/llm/dossier'
  );
  const { extractJsonObjectText } = await import('../src/lib/llm/router');

  const db = getDb();
  try {
    console.log(
      `Inspecting generation_jobs for deterministic portfolio dossier backfill (${apply ? 'APPLY' : 'DRY-RUN'})...`
    );

    const [portfolioRows, jobRows] = await Promise.all([
      db.select().from(portfolios),
      db.select().from(generationJobs),
    ]);

    const MAX_BEFORE_LOCK_MS = 24 * 60 * 60 * 1000;
    const CLOCK_SKEW_AFTER_LOCK_MS = 5 * 60 * 1000;
    const completedJobs = jobRows.filter((j) => j.status === 'completed');

    let matchedCount = 0;
    let updatedCount = 0;

    for (const p of portfolioRows) {
      const hasExistingDossier =
        (Array.isArray(p.methodology_notes) && p.methodology_notes.length > 0) ||
        Boolean(p.reasoning_trace?.trim()) ||
        (Array.isArray(p.cited_sources) && p.cited_sources.length > 0) ||
        (Array.isArray(p.search_queries) && p.search_queries.length > 0);
      if (hasExistingDossier) continue;

      const normPrompt = p.prompt_text.trim().toLowerCase().replace(/\s+/g, ' ');
      const normModel = p.model_id.trim().toLowerCase();
      const lockedMs = p.created_at.getTime();

      const match = completedJobs
        .filter((j) => {
          const jPrompt = j.prompt_text.trim().toLowerCase().replace(/\s+/g, ' ');
          const jModel = j.model_id.trim().toLowerCase();
          if (jPrompt !== normPrompt || jModel !== normModel) return false;
          const jobFinishedMs = (j.completed_at ?? j.created_at).getTime();
          if (jobFinishedMs > lockedMs + CLOCK_SKEW_AFTER_LOCK_MS) return false;
          return Math.abs(lockedMs - jobFinishedMs) <= MAX_BEFORE_LOCK_MS;
        })
        .sort((a, b) => {
          const da = Math.abs(
            (a.completed_at ?? a.created_at).getTime() - lockedMs
          );
          const dbMs = Math.abs(
            (b.completed_at ?? b.created_at).getTime() - lockedMs
          );
          return da - dbMs;
        })[0];

      if (!match) continue;

      const queries = Array.from(
        new Set([
          ...(Array.isArray(match.search_queries) ? match.search_queries : []),
          ...(Array.isArray(match.search_queries_json)
            ? match.search_queries_json
            : []),
        ].map((q) => q.trim()).filter(Boolean))
      );

      let notes = sanitizeMethodologyNotes(match.methodology_notes);
      if (!notes && match.raw_llm_output) {
        try {
          const jsonText = extractJsonObjectText(match.raw_llm_output);
          const parsed = JSON.parse(jsonText) as { methodology_notes?: unknown };
          notes = sanitizeMethodologyNotes(parsed?.methodology_notes);
        } catch {
          // Ignore non-JSON or malformed legacy raw output
        }
      }

      const trace = match.reasoning_trace?.trim() || null;
      const traceType = trace ? (match.reasoning_type ?? null) : null;
      const sources = Array.isArray(match.cited_sources)
        ? normalizeCitedSources(match.cited_sources)
        : [];

      const hasAnyData =
        Boolean(notes?.length) ||
        Boolean(trace) ||
        sources.length > 0 ||
        queries.length > 0;

      if (!hasAnyData) continue;

      matchedCount++;
      console.log(
        `- ${p.slug} <- job ${match.id}: notes=${notes?.length ?? 0}, trace=${trace ? `${trace.length}ch (${traceType})` : 'none'}, sources=${sources.length}, queries=${queries.length}`
      );

      if (apply) {
        await db
          .update(portfolios)
          .set({
            ...(notes?.length ? { methodology_notes: notes } : {}),
            ...(trace ? { reasoning_trace: trace, reasoning_type: traceType } : {}),
            ...(sources.length > 0 ? { cited_sources: sources } : {}),
            ...(queries.length > 0 ? { search_queries: queries } : {}),
          })
          .where(eq(portfolios.id, p.id));
        updatedCount++;
      }
    }

    console.log(
      `\nSummary: ${portfolioRows.length} portfolios scanned, ${jobRows.length} generation_jobs scanned, ${matchedCount} deterministic matches, ${updatedCount} updated.`
    );
  } finally {
    await getSqlClient().end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error('Dossier backfill failed:', err);
  process.exit(1);
});
