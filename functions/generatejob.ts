import { createHash, timingSafeEqual } from 'node:crypto';
import { attachDatabasePool, waitUntil } from '@neon/functions';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';
import * as schema from '../src/db/schema';
import {
  generationJobs,
  promptGroups,
  type CitedSourceItem,
  type ExcludedCandidateItem,
  type GenerationJobRow,
  type ReasoningType,
} from '../src/db/schema';
import { getDecryptedUserOpenRouterKey } from '../src/lib/byok/openrouter';
import { loadUniverseConstituentSymbols } from '../src/lib/market/index-constituents';
import { normalizeCitedSources } from '../src/lib/llm/dossier';
import type { LlmProvider } from '../src/lib/llm/models';
import {
  getMarketConfig,
  normalizeMarketCode,
} from '../src/lib/markets/registry';
import {
  LLM_WORKER_HARD_TIMEOUT_MS,
  LLM_WORKER_IDLE_TIMEOUT_MS,
  LLM_WORKER_REPAIR_TIMEOUT_MS,
  LlmGatewayTimeoutError,
  LlmTimeoutError,
  LlmTruncatedError,
  buildJsonRepairSystemPrompt,
  buildJsonRepairUserPrompt,
  buildSystemPrompt,
  defaultProviderCaller,
  detectRequestedStockCount,
  formatElapsedTimeoutMessage,
  formatProviderErrorMessage,
  getCurrentDateIsoForMarket,
  getMaxRationaleWords,
  isTimeoutError,
  isUpstreamGatewayTimeoutError,
  parseAndValidateLlmJson,
  type LlmPortfolioOutput,
  type ProviderTelemetryEvent,
} from '../src/lib/llm/router';
import { cachePreviewMarketData } from '../src/lib/portfolios/service';
import { validatePortfolioCandidate } from '../src/lib/portfolios/validator';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);
const db = drizzle(pool, { schema });

const HEARTBEAT_INTERVAL_MS = 5_000;
const inFlightJobIds = new Set<string>();
let sigintInstalled = false;

if (!sigintInstalled) {
  sigintInstalled = true;
  process.on('SIGINT', () => {
    const ids = Array.from(inFlightJobIds);
    if (ids.length === 0) return;
    const now = new Date();
    void db
      .update(generationJobs)
      .set({
        status: 'failed',
        heartbeat_at: now,
        completed_at: now,
        error_code: 'WORKER_EVICTED',
        error_message:
          'Worker isolate evicted by runtime — retry from saved stage.',
        progress_stage: 'Worker interrupted',
      })
      .where(
        and(
          inArray(generationJobs.id, ids),
          inArray(generationJobs.status, [
            'running_llm',
            'repairing_json',
            'validating_market',
          ])
        )
      )
      .catch((err) => {
        console.error('SIGINT eviction update failed:', err);
      });
  });
}

const dispatchBodySchema = z.object({
  jobId: z.string().uuid(),
  mode: z.enum(['start', 'retry_from_stage']).default('start'),
});

function verifyWorkerSecret(headerValue: string | null): boolean {
  const configured = process.env.WORKER_SHARED_SECRET?.trim();
  if (!configured || !headerValue) return false;
  const expected = createHash('sha256').update(configured).digest();
  const actual = createHash('sha256').update(headerValue.trim()).digest();
  return timingSafeEqual(expected, actual);
}

class ByokKeyMissingError extends Error {
  readonly code = 'BYOK_KEY_MISSING' as const;
  constructor(
    message = 'OpenRouter API key not found. Reconnect your key in Dashboard settings.'
  ) {
    super(message);
    this.name = 'ByokKeyMissingError';
  }
}

function classifyErrorCode(err: unknown, cancelled: boolean): string {
  if (cancelled) return 'CANCELLED';
  if (err instanceof ByokKeyMissingError) return err.code;
  if (err instanceof LlmTruncatedError) return 'MAX_TOKENS';
  if (err instanceof LlmGatewayTimeoutError || isUpstreamGatewayTimeoutError(err)) {
    return 'GATEWAY_TIMEOUT';
  }
  if (err instanceof LlmTimeoutError || isTimeoutError(err)) {
    return 'TIMEOUT';
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/max_tokens|truncated/i.test(msg)) return 'MAX_TOKENS';
  if (/json|schema|validation/i.test(msg)) return 'INVALID_JSON';
  return 'LLM_ERROR';
}

function formatWorkerErrorMessage(
  err: unknown,
  elapsedMs: number,
  cancelled: boolean,
  extraSecrets: Array<string | undefined> = []
): string {
  if (cancelled) return 'Generation cancelled by admin.';
  if (err instanceof ByokKeyMissingError) return err.message;
  if (err instanceof LlmGatewayTimeoutError || isUpstreamGatewayTimeoutError(err)) {
    const secs = Math.max(1, Math.round(elapsedMs / 1000));
    return `Upstream API returned 504 Gateway Timeout after ${secs}s. Retry once, disable Web Search, or select another model.`;
  }
  if (err instanceof LlmTimeoutError || isTimeoutError(err)) {
    const raw = err instanceof Error ? err.message : '';
    if (/stalled/i.test(raw)) {
      return raw;
    }
    return formatElapsedTimeoutMessage(elapsedMs);
  }
  return formatProviderErrorMessage(err, [
    process.env.GEMINI_API_KEY,
    process.env.ANTHROPIC_API_KEY,
    process.env.OPENAI_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.WORKER_SHARED_SECRET,
    process.env.BYOK_ENCRYPTION_KEY,
    ...extraSecrets,
  ]);
}

async function runGenerationJobPipeline(
  job: GenerationJobRow,
  startFromSavedRaw: boolean
): Promise<void> {
  const jobId = job.id;
  inFlightJobIds.add(jobId);

  const pipelineStartMs = Date.now();
  const abortController = new AbortController();
  let cancelled = false;

  let ttftMs: number | null = startFromSavedRaw ? (job.ttft_ms ?? null) : null;
  let thoughtChunksCount = startFromSavedRaw ? job.thought_chunks_count : 0;
  let outputChars = startFromSavedRaw ? job.output_chars : 0;
  const searchQueries = new Set<string>(
    startFromSavedRaw && Array.isArray(job.search_queries_json)
      ? job.search_queries_json
      : []
  );
  let actualWebSearchUsed: boolean | null = startFromSavedRaw
    ? job.actual_web_search_used
    : null;
  let finishReason: string | null = startFromSavedRaw
    ? job.finish_reason
    : null;
  let rawLlmOutput: string | null = startFromSavedRaw
    ? job.raw_llm_output
    : null;
  let reasoningTrace: string | null = startFromSavedRaw
    ? job.reasoning_trace
    : null;
  let reasoningType: ReasoningType | null = startFromSavedRaw
    ? job.reasoning_type
    : null;
  let citedSources: CitedSourceItem[] =
    startFromSavedRaw && Array.isArray(job.cited_sources)
      ? normalizeCitedSources(job.cited_sources)
      : [];
  let methodologyNotes: string[] | null =
    startFromSavedRaw && Array.isArray(job.methodology_notes)
      ? job.methodology_notes
      : null;
  let excludedCandidates: ExcludedCandidateItem[] | null =
    startFromSavedRaw && Array.isArray(job.excluded_candidates)
      ? job.excluded_candidates
      : null;
  let limitations: string[] | null =
    startFromSavedRaw && Array.isArray(job.limitations)
      ? job.limitations
      : null;

  let currentProgressStage = startFromSavedRaw
    ? 'Parsing & validating JSON...'
    : 'Thinking & generating picks...';
  let heartbeatRunning = false;

  const flushHeartbeat = async () => {
    if (heartbeatRunning) return;
    heartbeatRunning = true;
    try {
      const elapsedMs = Math.max(0, Date.now() - pipelineStartMs);
      const [row] = await db
        .update(generationJobs)
        .set({
          heartbeat_at: new Date(),
          elapsed_ms: elapsedMs,
          ttft_ms: ttftMs,
          thought_chunks_count: thoughtChunksCount,
          output_chars: outputChars,
          search_queries_count: searchQueries.size,
          search_queries_json: Array.from(searchQueries),
          actual_web_search_used: actualWebSearchUsed,
          progress_stage: currentProgressStage,
        })
        .where(
          and(
            eq(generationJobs.id, jobId),
            inArray(generationJobs.status, [
              'running_llm',
              'repairing_json',
              'validating_market',
            ])
          )
        )
        .returning({ cancel_requested: generationJobs.cancel_requested });

      if (row?.cancel_requested && !cancelled) {
        cancelled = true;
        abortController.abort(new Error('Generation cancelled by admin.'));
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'worker_heartbeat_error',
          jobId,
          error: formatProviderErrorMessage(err),
        })
      );
    } finally {
      heartbeatRunning = false;
    }
  };

  const checkCancelFlag = async (): Promise<boolean> => {
    if (cancelled) return true;
    const [row] = await db
      .select({ cancel_requested: generationJobs.cancel_requested })
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId));
    if (row?.cancel_requested) {
      cancelled = true;
      abortController.abort(new Error('Generation cancelled by admin.'));
      return true;
    }
    return false;
  };

  const handleTelemetry = (event: ProviderTelemetryEvent) => {
    if (event.type === 'chunk') {
      if (ttftMs === null) {
        ttftMs = Math.max(0, Date.now() - pipelineStartMs);
      }
      if (event.isThought) {
        thoughtChunksCount++;
      } else {
        outputChars += event.textChars;
      }
    } else if (event.type === 'search_query') {
      const q = event.query.trim();
      if (q) {
        searchQueries.add(q);
        actualWebSearchUsed = true;
      }
    } else if (event.type === 'meta') {
      if (event.finishReason) {
        finishReason = event.finishReason;
      }
      if (event.actualWebSearchUsed !== undefined) {
        actualWebSearchUsed = event.actualWebSearchUsed;
      }
    }
  };

  const heartbeatTimer = setInterval(() => {
    void flushHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);

  const requestedCount = detectRequestedStockCount(job.prompt_text);
  const maxRationaleWords = getMaxRationaleWords(requestedCount);
  const provider = job.provider as LlmProvider;
  const market = normalizeMarketCode(job.market);
  const marketCfg = getMarketConfig(market);
  let byokApiKey: string | undefined;

  try {
    if (job.billing_source === 'byok') {
      if (!job.owner_user_id || provider !== 'openrouter') {
        throw new ByokKeyMissingError();
      }
      let decrypted: string | null = null;
      try {
        decrypted = await getDecryptedUserOpenRouterKey(db, job.owner_user_id);
      } catch {
        throw new ByokKeyMissingError();
      }
      if (!decrypted) {
        throw new ByokKeyMissingError();
      }
      byokApiKey = decrypted;
    }

    // Stage 1: running_llm (skipped on retry_from_stage when raw_llm_output is already saved)
    if (!startFromSavedRaw || !rawLlmOutput?.trim()) {
      currentProgressStage = 'Thinking & generating picks...';
      let allowedUniverse: Awaited<
        ReturnType<typeof loadUniverseConstituentSymbols>
      > = null;
      try {
        let groupUniverseLabel: string | null = null;
        if (job.prompt_group_id) {
          const [groupRow] = await db
            .select({ universe_label: promptGroups.universe_label })
            .from(promptGroups)
            .where(eq(promptGroups.id, job.prompt_group_id))
            .limit(1);
          groupUniverseLabel = groupRow?.universe_label ?? null;
        }
        allowedUniverse = await loadUniverseConstituentSymbols(db, {
          universeLabel: groupUniverseLabel,
          benchmarkIndex: null,
          prompt: job.prompt_text,
          market,
        });
      } catch (err) {
        console.warn(
          JSON.stringify({
            event: 'stage1_universe_roster_load_error',
            jobId,
            error: formatProviderErrorMessage(err),
          })
        );
        allowedUniverse = null;
      }

      const llmOut = await defaultProviderCaller({
        provider,
        apiModel: job.api_model,
        ...(byokApiKey ? { apiKeyOverride: byokApiKey } : {}),
        systemPrompt: buildSystemPrompt(
          maxRationaleWords,
          getCurrentDateIsoForMarket(market),
          job.web_search_enabled,
          market,
          allowedUniverse
        ),
        userPrompt: [
          `Investment Prompt: ${job.prompt_text.trim()}`,
          `Benchmark Index: ${marketCfg.benchmarkName} (${marketCfg.benchmarkSymbol})`,
          ...(job.web_search_enabled
            ? [
                'First perform 2–4 broad live web searches and write 2–3 short bullet lines summarizing the current market leaders you found, then output the ```json portfolio block.',
              ]
            : []),
        ].join('\n'),
        webSearchEnabled: job.web_search_enabled,
        includeThoughts: true,
        timeoutMs: LLM_WORKER_HARD_TIMEOUT_MS,
        idleTimeoutMs: LLM_WORKER_IDLE_TIMEOUT_MS,
        signal: abortController.signal,
        onTelemetry: handleTelemetry,
        onNotice: (msg) => {
          if (/web search is not supported|unsupported for/i.test(msg)) {
            actualWebSearchUsed = false;
          }
        },
      });

      rawLlmOutput = llmOut.text;
      finishReason = llmOut.finishReason ?? finishReason;
      if (llmOut.reasoningTrace) {
        reasoningTrace = llmOut.reasoningTrace;
        reasoningType = llmOut.reasoningType ?? null;
      }
      if (Array.isArray(llmOut.citedSources) && llmOut.citedSources.length > 0) {
        citedSources = normalizeCitedSources([
          ...citedSources,
          ...llmOut.citedSources,
        ]);
      }
      if (Array.isArray(llmOut.searchQueries)) {
        for (const q of llmOut.searchQueries) {
          if (q.trim()) searchQueries.add(q.trim());
        }
      }
      if (llmOut.actualWebSearchUsed !== undefined) {
        actualWebSearchUsed = llmOut.actualWebSearchUsed;
      }

      // Persist raw_llm_output + dossier artifacts durably BEFORE parsing JSON.
      const normalizedQueries = Array.from(searchQueries);
      await db
        .update(generationJobs)
        .set({
          raw_llm_output: rawLlmOutput,
          reasoning_trace: reasoningTrace,
          reasoning_type: reasoningType,
          cited_sources: citedSources.length > 0 ? citedSources : null,
          search_queries: normalizedQueries.length > 0 ? normalizedQueries : null,
          finish_reason: finishReason,
          actual_web_search_used: actualWebSearchUsed,
          search_queries_count: normalizedQueries.length,
          search_queries_json: normalizedQueries,
          thought_chunks_count: thoughtChunksCount,
          output_chars: outputChars,
          ttft_ms: ttftMs,
          elapsed_ms: Math.max(0, Date.now() - pipelineStartMs),
          heartbeat_at: new Date(),
        })
        .where(eq(generationJobs.id, jobId));
    }

    if (await checkCancelFlag()) {
      throw new Error('Generation cancelled by admin.');
    }

    // Stage 2: repairing_json (deterministic cleanup first, then fast non-thinking repair only if needed)
    currentProgressStage = 'Parsing & validating JSON...';
    await db
      .update(generationJobs)
      .set({
        status: 'repairing_json',
        progress_stage: currentProgressStage,
        heartbeat_at: new Date(),
        elapsed_ms: Math.max(0, Date.now() - pipelineStartMs),
      })
      .where(eq(generationJobs.id, jobId));

    let parsedOutput: LlmPortfolioOutput;
    try {
      parsedOutput = parseAndValidateLlmJson(
        rawLlmOutput ?? '',
        maxRationaleWords,
        citedSources
      );
    } catch (parseErr) {
      if (finishReason === 'MAX_TOKENS') {
        throw new LlmTruncatedError(
          `Model output truncated at max output tokens (finishReason: MAX_TOKENS): ${parseErr instanceof Error ? parseErr.message : 'invalid JSON'}.`
        );
      }

      currentProgressStage = 'Repairing JSON formatting...';
      await db
        .update(generationJobs)
        .set({
          progress_stage: currentProgressStage,
          heartbeat_at: new Date(),
        })
        .where(eq(generationJobs.id, jobId));

      const repairOut = await defaultProviderCaller({
        provider,
        apiModel: job.api_model,
        ...(byokApiKey ? { apiKeyOverride: byokApiKey } : {}),
        systemPrompt: buildJsonRepairSystemPrompt(maxRationaleWords),
        userPrompt: buildJsonRepairUserPrompt(
          job.prompt_text,
          rawLlmOutput ?? '',
          parseErr instanceof Error ? parseErr.message : 'Invalid JSON'
        ),
        webSearchEnabled: false,
        disableThinking: true,
        includeThoughts: false,
        timeoutMs: LLM_WORKER_REPAIR_TIMEOUT_MS,
        idleTimeoutMs: LLM_WORKER_REPAIR_TIMEOUT_MS,
        signal: abortController.signal,
        onTelemetry: handleTelemetry,
      });

      const repairedText = repairOut.text;
      parsedOutput = parseAndValidateLlmJson(
        repairedText,
        maxRationaleWords,
        citedSources
      );
      rawLlmOutput = repairedText;
      finishReason = repairOut.finishReason ?? finishReason;
      await db
        .update(generationJobs)
        .set({
          raw_llm_output: rawLlmOutput,
          finish_reason: finishReason,
          heartbeat_at: new Date(),
        })
        .where(eq(generationJobs.id, jobId));
    }
    if (
      Array.isArray(parsedOutput.methodology_notes) &&
      parsedOutput.methodology_notes.length > 0
    ) {
      methodologyNotes = parsedOutput.methodology_notes;
    }
    if (
      Array.isArray(parsedOutput.excluded_candidates) &&
      parsedOutput.excluded_candidates.length > 0
    ) {
      excludedCandidates = parsedOutput.excluded_candidates;
    }
    if (
      Array.isArray(parsedOutput.limitations) &&
      parsedOutput.limitations.length > 0
    ) {
      limitations = parsedOutput.limitations;
    }

    if (await checkCancelFlag()) {
      throw new Error('Generation cancelled by admin.');
    }

    // Stage 3: validating_market (DB read-through cache + fast-fail Yahoo)
    currentProgressStage = `Verifying 0/${parsedOutput.holdings.length} tickers...`;
    await db
      .update(generationJobs)
      .set({
        status: 'validating_market',
        progress_stage: currentProgressStage,
        heartbeat_at: new Date(),
        elapsed_ms: Math.max(0, Date.now() - pipelineStartMs),
      })
      .where(eq(generationJobs.id, jobId));

    const normalizedQueries = Array.from(searchQueries);
    const preview = await validatePortfolioCandidate(
      db,
      {
        title: parsedOutput.title,
        prompt_text: job.prompt_text,
        model_id: job.model_id,
        model_provider: job.provider,
        web_search_enabled: actualWebSearchUsed ?? job.web_search_enabled,
        generation_mode: 'api_web_search',
        market,
        holdings: parsedOutput.holdings,
        methodology_notes: methodologyNotes,
        reasoning_trace: reasoningTrace,
        reasoning_type: reasoningType,
        cited_sources: citedSources.length > 0 ? citedSources : null,
        search_queries: normalizedQueries.length > 0 ? normalizedQueries : null,
        excluded_candidates: excludedCandidates,
        limitations,
      },
      {
        signal: abortController.signal,
        onProgress: ({ message }) => {
          currentProgressStage = message;
        },
      }
    );

    currentProgressStage = 'Saving market data snapshot...';
    await cachePreviewMarketData(db, preview);

    if (await checkCancelFlag()) {
      throw new Error('Generation cancelled by admin.');
    }

    // Stage 4: completed
    const finalElapsedMs = Math.max(0, Date.now() - pipelineStartMs);
    const now = new Date();
    const previewWithoutBars = {
      ...preview,
      fetched_bars: [],
    } as unknown as Record<string, unknown>;

    // Stop heartbeat before writing terminal job status so it cannot race/overwrite.
    clearInterval(heartbeatTimer);

    const [completedRow] = await db
      .update(generationJobs)
      .set({
        status: 'completed',
        progress_stage: 'Ready to lock',
        preview_json: previewWithoutBars,
        raw_llm_output: rawLlmOutput,
        methodology_notes: methodologyNotes,
        reasoning_trace: reasoningTrace,
        reasoning_type: reasoningType,
        cited_sources: citedSources.length > 0 ? citedSources : null,
        search_queries: normalizedQueries.length > 0 ? normalizedQueries : null,
        excluded_candidates: excludedCandidates,
        limitations,
        finish_reason: finishReason,
        actual_web_search_used: actualWebSearchUsed,
        search_queries_count: normalizedQueries.length,
        search_queries_json: normalizedQueries,
        thought_chunks_count: thoughtChunksCount,
        output_chars: outputChars,
        ttft_ms: ttftMs,
        elapsed_ms: finalElapsedMs,
        heartbeat_at: now,
        completed_at: now,
        error_code: null,
        error_message: null,
      })
      .where(
        and(
          eq(generationJobs.id, jobId),
          eq(generationJobs.cancel_requested, false)
        )
      )
      .returning({ id: generationJobs.id });

    if (!completedRow) {
      await db
        .update(generationJobs)
        .set({
          status: 'cancelled',
          progress_stage: 'Cancelled',
          heartbeat_at: now,
          completed_at: now,
          error_code: 'CANCELLED',
          error_message: 'Generation cancelled by admin.',
        })
        .where(eq(generationJobs.id, jobId));
    }
  } catch (err) {
    clearInterval(heartbeatTimer);
    const finalElapsedMs = Math.max(0, Date.now() - pipelineStartMs);
    const now = new Date();
    const wasCancelled =
      cancelled ||
      abortController.signal.aborted ||
      (err instanceof Error &&
        err.name === 'AbortError' &&
        (await checkCancelFlag().catch(() => false)));
    const errorCode = classifyErrorCode(err, wasCancelled);
    const errorMessage = formatWorkerErrorMessage(
      err,
      finalElapsedMs,
      wasCancelled,
      byokApiKey ? [byokApiKey] : []
    );

    await db
      .update(generationJobs)
      .set({
        status: wasCancelled ? 'cancelled' : 'failed',
        progress_stage: wasCancelled ? 'Cancelled' : 'Failed',
        raw_llm_output: rawLlmOutput,
        methodology_notes: methodologyNotes,
        reasoning_trace: reasoningTrace,
        reasoning_type: reasoningType,
        cited_sources: citedSources.length > 0 ? citedSources : null,
        search_queries: searchQueries.size > 0 ? Array.from(searchQueries) : null,
        excluded_candidates: excludedCandidates,
        limitations,
        finish_reason: finishReason,
        actual_web_search_used: actualWebSearchUsed,
        search_queries_count: searchQueries.size,
        search_queries_json: Array.from(searchQueries),
        thought_chunks_count: thoughtChunksCount,
        output_chars: outputChars,
        ttft_ms: ttftMs,
        elapsed_ms: finalElapsedMs,
        heartbeat_at: now,
        completed_at: now,
        error_code: errorCode,
        error_message: errorMessage,
      })
      .where(eq(generationJobs.id, jobId))
      .catch((dbErr) => {
        console.error('Failed to persist job error state:', dbErr);
      });
  } finally {
    clearInterval(heartbeatTimer);
    inFlightJobIds.delete(jobId);
  }
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { Allow: 'POST' } }
    );
  }

  if (!process.env.WORKER_SHARED_SECRET?.trim()) {
    return Response.json(
      { error: 'Worker secret is not configured' },
      { status: 503 }
    );
  }

  if (!verifyWorkerSecret(request.headers.get('x-worker-secret'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = dispatchBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid dispatch payload', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { jobId, mode } = parsed.data;
  const now = new Date();

  let claimed: GenerationJobRow | undefined;
  let startFromSavedRaw = false;

  if (mode === 'retry_from_stage') {
    const [existing] = await db
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId))
      .limit(1);

    if (!existing) {
      return Response.json({ error: 'Job not found' }, { status: 404 });
    }

    const wasTruncated =
      existing.error_code === 'MAX_TOKENS' ||
      existing.finish_reason === 'MAX_TOKENS' ||
      existing.finish_reason === 'length';
    const canResumeRaw =
      Boolean(existing.raw_llm_output?.trim()) && !wasTruncated;
    startFromSavedRaw = canResumeRaw;
    const targetStatus = canResumeRaw ? 'repairing_json' : 'running_llm';
    const targetStage = canResumeRaw
      ? 'Resuming from saved LLM output...'
      : 'Thinking & generating picks...';

    const [row] = await db
      .update(generationJobs)
      .set({
        status: targetStatus,
        progress_stage: targetStage,
        cancel_requested: false,
        started_at: canResumeRaw ? existing.started_at ?? now : now,
        heartbeat_at: now,
        completed_at: null,
        error_code: null,
        error_message: null,
        ...(!canResumeRaw
          ? {
              ttft_ms: null,
              elapsed_ms: 0,
              thought_chunks_count: 0,
              output_chars: 0,
              search_queries_count: 0,
              search_queries_json: [],
              search_queries: null,
              actual_web_search_used: null,
              finish_reason: null,
              raw_llm_output: null,
              methodology_notes: null,
              reasoning_trace: null,
              reasoning_type: null,
              cited_sources: null,
              excluded_candidates: null,
              limitations: null,
            }
          : {}),
        attempt_count: sql`${generationJobs.attempt_count} + 1`,
      })
      .where(
        and(
          eq(generationJobs.id, jobId),
          inArray(generationJobs.status, ['queued', 'failed', 'cancelled'])
        )
      )
      .returning();
    claimed = row;
  } else {
    const [row] = await db
      .update(generationJobs)
      .set({
        status: 'running_llm',
        progress_stage: 'Thinking & generating picks...',
        cancel_requested: false,
        started_at: now,
        heartbeat_at: now,
        elapsed_ms: 0,
        completed_at: null,
        error_code: null,
        error_message: null,
        attempt_count: sql`${generationJobs.attempt_count} + 1`,
      })
      .where(
        and(
          eq(generationJobs.id, jobId),
          eq(generationJobs.status, 'queued')
        )
      )
      .returning();
    claimed = row;
  }

  if (!claimed) {
    return Response.json(
      { accepted: false, duplicate: true, jobId },
      { status: 202 }
    );
  }

  waitUntil(
    runGenerationJobPipeline(claimed, startFromSavedRaw).catch((err) => {
      console.error('Unhandled worker pipeline error:', err);
    })
  );

  return Response.json(
    { accepted: true, jobId, mode, resumedFromRaw: startFromSavedRaw },
    { status: 202 }
  );
}
