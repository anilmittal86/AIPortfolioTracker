import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  generationJobs,
  type GenerationJobRow,
} from '@/db/schema';
import {
  ACTIVE_JOB_STATUSES,
  isActiveJobStatus,
  type GenerationJobItem,
} from '@/lib/jobs/types';
import { sanitizeSecretText } from '@/lib/llm/router';
import {
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';
import type { PortfolioValidationPreview } from '@/lib/portfolios/preview-helpers';

export { ACTIVE_JOB_STATUSES, isActiveJobStatus, type GenerationJobItem };

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const STALE_HEARTBEAT_MS = 90_000;
export const WORKER_DISPATCH_TIMEOUT_MS = 10_000;
export const MAX_ACTIVE_JOBS_PER_USER = 4;

export function serializeGenerationJob(
  row: GenerationJobRow
): GenerationJobItem {
  return {
    id: row.id,
    submission_id: row.submission_id,
    prompt_group_id: row.prompt_group_id ?? null,
    owner_user_id: row.owner_user_id ?? null,
    billing_source: row.billing_source ?? 'platform',
    market: normalizeMarketCode(row.market),
    prompt_text: row.prompt_text,
    model_id: row.model_id,
    provider: row.provider,
    api_model: row.api_model,
    web_search_enabled: row.web_search_enabled,
    actual_web_search_used: row.actual_web_search_used,
    status: row.status,
    cancel_requested: row.cancel_requested,
    progress_stage: row.progress_stage,
    attempt_count: row.attempt_count,
    started_at: row.started_at ? row.started_at.toISOString() : null,
    heartbeat_at: row.heartbeat_at ? row.heartbeat_at.toISOString() : null,
    completed_at: row.completed_at ? row.completed_at.toISOString() : null,
    ttft_ms: row.ttft_ms,
    elapsed_ms: row.elapsed_ms,
    thought_chunks_count: row.thought_chunks_count,
    output_chars: row.output_chars,
    search_queries_count: row.search_queries_count,
    search_queries: Array.isArray(row.search_queries) && row.search_queries.length > 0
      ? row.search_queries
      : Array.isArray(row.search_queries_json)
        ? row.search_queries_json
        : [],
    methodology_notes: Array.isArray(row.methodology_notes)
      ? row.methodology_notes
      : null,
    has_reasoning_trace: Boolean(row.reasoning_trace?.trim()),
    reasoning_type: row.reasoning_type ?? null,
    cited_sources_count: Array.isArray(row.cited_sources)
      ? row.cited_sources.length
      : 0,
    finish_reason: row.finish_reason,
    has_raw_llm_output: Boolean(row.raw_llm_output?.trim()),
    preview_json: row.preview_json
      ? (row.preview_json as unknown as PortfolioValidationPreview)
      : null,
    error_code: row.error_code,
    error_message: row.error_message,
    created_at: row.created_at.toISOString(),
  };
}

export async function markStaleGenerationJobsFailed(
  db: AnyPgDb,
  staleMs: number = STALE_HEARTBEAT_MS
): Promise<number> {
  const cutoffDate = new Date(Date.now() - staleMs);
  const cutoffIso = cutoffDate.toISOString();
  const now = new Date();
  const interrupted = await db
    .update(generationJobs)
    .set({
      status: 'failed',
      progress_stage: 'Worker interrupted',
      completed_at: now,
      error_code: 'WORKER_INTERRUPTED',
      error_message: 'Worker interrupted — retry from saved stage',
    })
    .where(
      and(
        inArray(generationJobs.status, [
          'running_llm',
          'repairing_json',
          'validating_market',
        ]),
        sql`COALESCE(${generationJobs.heartbeat_at}, ${generationJobs.started_at}, ${generationJobs.created_at}) < ${cutoffIso}::timestamptz`
      )
    )
    .returning({ id: generationJobs.id });

  const unclaimed = await db
    .update(generationJobs)
    .set({
      status: 'failed',
      progress_stage: 'Worker unclaimed',
      completed_at: now,
      error_code: 'WORKER_UNCLAIMED',
      error_message: 'Worker never claimed job — click Retry to dispatch again.',
    })
    .where(
      and(
        eq(generationJobs.status, 'queued'),
        lt(generationJobs.created_at, cutoffDate)
      )
    )
    .returning({ id: generationJobs.id });

  return interrupted.length + unclaimed.length;
}

export async function countActiveJobsForOwner(
  db: AnyPgDb,
  ownerUserId: string
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.owner_user_id, ownerUserId),
        inArray(generationJobs.status, [...ACTIVE_JOB_STATUSES])
      )
    );
  return Number(row?.count ?? 0);
}

export async function listAdminGenerationJobs(
  db: AnyPgDb,
  limit = 20,
  options?: { ownerUserId?: string | null }
): Promise<{ jobs: GenerationJobItem[]; active_count: number }> {
  await markStaleGenerationJobsFailed(db);

  const rows =
    options?.ownerUserId !== undefined
      ? options.ownerUserId === null
        ? await db
            .select()
            .from(generationJobs)
            .where(sql`${generationJobs.owner_user_id} IS NULL`)
            .orderBy(desc(generationJobs.created_at))
            .limit(limit)
        : await db
            .select()
            .from(generationJobs)
            .where(eq(generationJobs.owner_user_id, options.ownerUserId))
            .orderBy(desc(generationJobs.created_at))
            .limit(limit)
      : await db
          .select()
          .from(generationJobs)
          .orderBy(desc(generationJobs.created_at))
          .limit(limit);

  const jobs = rows.map(serializeGenerationJob);
  const activeCount = jobs.filter((j) => isActiveJobStatus(j.status)).length;
  return { jobs, active_count: activeCount };
}

export async function findActiveDuplicateJob(
  db: AnyPgDb,
  promptText: string,
  modelId: string,
  market: MarketCode = 'IN',
  ownerUserId?: string | null
): Promise<GenerationJobRow | null> {
  const conditions = [
    eq(generationJobs.prompt_text, promptText.trim()),
    eq(generationJobs.model_id, modelId.trim()),
    eq(generationJobs.market, market),
    inArray(generationJobs.status, [...ACTIVE_JOB_STATUSES]),
  ];
  if (ownerUserId !== undefined) {
    conditions.push(
      ownerUserId === null
        ? isNull(generationJobs.owner_user_id)
        : eq(generationJobs.owner_user_id, ownerUserId)
    );
  }
  const [row] = await db
    .select()
    .from(generationJobs)
    .where(and(...conditions))
    .orderBy(desc(generationJobs.created_at))
    .limit(1);

  return row ?? null;
}

export async function dispatchJobToNeonWorker(
  jobId: string,
  mode: 'start' | 'retry_from_stage' = 'start'
): Promise<{ ok: true } | { ok: false; error: string }> {
  const workerUrl = process.env.NEON_GENERATE_JOB_URL?.trim();
  const workerSecret = process.env.WORKER_SHARED_SECRET?.trim();

  if (!workerUrl || !workerSecret) {
    return {
      ok: false,
      error:
        'NEON_GENERATE_JOB_URL or WORKER_SHARED_SECRET is not configured on this server.',
    };
  }

  try {
    const res = await fetch(workerUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Secret': workerSecret,
      },
      body: JSON.stringify({ jobId, mode }),
      signal: AbortSignal.timeout(WORKER_DISPATCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const detail = sanitizeSecretText(text.slice(0, 200), [workerSecret]);
      return {
        ok: false,
        error: `Worker dispatch failed (${res.status})${detail ? `: ${detail}` : ''}`,
      };
    }

    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    return {
      ok: false,
      error: `Worker dispatch error: ${sanitizeSecretText(raw, [workerSecret])}`,
    };
  }
}
