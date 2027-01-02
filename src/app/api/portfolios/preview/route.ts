import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { clearDiscoveryCache } from '@/lib/llm/discovery';
import {
  formatProviderErrorMessage,
  generatePortfolioWithLlm,
} from '@/lib/llm/router';
import { loadUniverseConstituentSymbols } from '@/lib/market/index-constituents';
import { SUPPORTED_MARKETS } from '@/lib/markets/registry';
import { cachePreviewMarketData } from '@/lib/portfolios/service';
import {
  validatePortfolioCandidate,
  type PortfolioValidationPreview,
} from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const holdingInputSchema = z.object({
  symbol: z.string().trim().min(1),
  weight_pct: z.coerce.number().positive().max(100),
  rationale: z.string().trim().min(1).default('Manual thesis'),
});

const apiPreviewSchema = z.object({
  mode: z.literal('api'),
  prompt_text: z.string().trim().min(5),
  models: z.array(z.string().trim().min(1)).min(1).max(4),
  providers: z
    .record(z.enum(['google', 'anthropic', 'openrouter', 'openai']))
    .optional(),
  api_models: z.record(z.string().trim().min(1)).optional(),
  web_search_enabled: z.boolean().default(true),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
});

const manualPreviewSchema = z.object({
  mode: z.literal('manual'),
  title: z.string().trim().min(1).max(140),
  prompt_text: z.string().trim().min(1),
  model_id: z.string().trim().min(1),
  model_provider: z.string().trim().default('manual'),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
  holdings: z.array(holdingInputSchema).min(1).max(250),
});

const previewRequestSchema = z.discriminatedUnion('mode', [
  apiPreviewSchema,
  manualPreviewSchema,
]);

export type PreviewItemResponse =
  | {
      model_id: string;
      status: 'ok';
      preview: PortfolioValidationPreview;
      note?: string;
    }
  | {
      model_id: string;
      status: 'error';
      error: string;
    };

export type PreviewStreamStage =
  | 'llm_generating'
  | 'llm_repair'
  | 'validating'
  | 'caching';

export type PreviewStreamEvent =
  | {
      type: 'stage';
      model_id: string;
      stage: PreviewStreamStage;
      message: string;
      total?: number;
      cachedCount?: number;
    }
  | {
      type: 'result';
      previews: PreviewItemResponse[];
    }
  | {
      type: 'error';
      error: string;
    };

function isRequestAborted(signal: AbortSignal, err?: unknown): boolean {
  if (signal.aborted) return true;
  return Boolean(
    err &&
      typeof err === 'object' &&
      (err as { name?: unknown }).name === 'AbortError'
  );
}

async function runApiModelPreview(
  db: ReturnType<typeof getDb>,
  payload: z.infer<typeof apiPreviewSchema>,
  modelId: string,
  signal: AbortSignal,
  emit?: (event: PreviewStreamEvent) => void
): Promise<PreviewItemResponse> {
  const startedAt = Date.now();
  let llmMs = 0;
  let yahooMs = 0;
  let holdingsCount = 0;
  let resolvedWebSearch = payload.web_search_enabled;

  try {
    emit?.({
      type: 'stage',
      model_id: modelId,
      stage: 'llm_generating',
      message: 'Thinking & generating picks...',
    });

    let allowedUniverse: Awaited<
      ReturnType<typeof loadUniverseConstituentSymbols>
    > = null;
    try {
      allowedUniverse = await loadUniverseConstituentSymbols(db, {
        universeLabel: null,
        benchmarkIndex: null,
        prompt: payload.prompt_text,
        market: payload.market,
      });
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: 'preview_universe_roster_load_error',
          modelId,
          error: formatProviderErrorMessage(err),
        })
      );
      allowedUniverse = null;
    }

    const llmStart = Date.now();
    const llmRes = await generatePortfolioWithLlm({
      promptText: payload.prompt_text,
      modelId,
      market: payload.market,
      provider: payload.providers?.[modelId],
      apiModel: payload.api_models?.[modelId],
      webSearchEnabled: payload.web_search_enabled,
      allowedUniverse,
      signal,
      onStage: (stage, message) => {
        emit?.({ type: 'stage', model_id: modelId, stage, message });
      },
    });
    llmMs = Date.now() - llmStart;
    holdingsCount = llmRes.holdings.length;
    resolvedWebSearch = llmRes.webSearchEnabled;

    emit?.({
      type: 'stage',
      model_id: modelId,
      stage: 'validating',
      total: holdingsCount,
      cachedCount: 0,
      message: `Verifying 0/${holdingsCount} tickers...`,
    });

    const yahooStart = Date.now();
    const preview = await validatePortfolioCandidate(
      db,
      {
        title: llmRes.title,
        prompt_text: payload.prompt_text,
        model_id: llmRes.modelId,
        model_provider: llmRes.modelProvider,
        web_search_enabled: llmRes.webSearchEnabled,
        generation_mode: 'api_web_search',
        market: payload.market,
        holdings: llmRes.holdings,
        methodology_notes: llmRes.methodology_notes ?? null,
        reasoning_trace: llmRes.reasoningTrace ?? null,
        reasoning_type: llmRes.reasoningType ?? null,
        cited_sources:
          llmRes.citedSources && llmRes.citedSources.length > 0
            ? llmRes.citedSources
            : null,
        search_queries:
          llmRes.searchQueries && llmRes.searchQueries.length > 0
            ? llmRes.searchQueries
            : null,
        excluded_candidates: llmRes.excluded_candidates ?? null,
        limitations: llmRes.limitations ?? null,
      },
      {
        signal,
        onProgress: ({ total, cachedCount, message }) => {
          emit?.({
            type: 'stage',
            model_id: modelId,
            stage: 'validating',
            total,
            cachedCount,
            message,
          });
        },
      }
    );

    emit?.({
      type: 'stage',
      model_id: modelId,
      stage: 'caching',
      message: 'Saving market data snapshot...',
    });

    await cachePreviewMarketData(db, preview);
    yahooMs = Date.now() - yahooStart;
    const totalMs = Date.now() - startedAt;

    console.info(
      JSON.stringify({
        event: 'portfolio_preview_timing',
        modelId,
        apiModelUsed: llmRes.apiModelUsed,
        webSearchEnabled: resolvedWebSearch,
        llmMs,
        yahooMs,
        totalMs,
        holdingsCount,
        validCount: preview.valid_holdings.length,
        attempts: llmRes.attempts,
      })
    );

    return {
      model_id: modelId,
      status: 'ok',
      preview: { ...preview, fetched_bars: [] },
      ...(llmRes.note ? { note: llmRes.note } : {}),
    };
  } catch (err) {
    if (isRequestAborted(signal, err)) {
      return {
        model_id: modelId,
        status: 'error',
        error: 'Generation cancelled.',
      };
    }

    const totalMs = Date.now() - startedAt;
    const message = formatProviderErrorMessage(err);
    if (/no longer available|not_found|404/i.test(message)) {
      clearDiscoveryCache();
    }
    console.error(
      JSON.stringify({
        event: 'portfolio_preview_error',
        modelId,
        webSearchEnabled: resolvedWebSearch,
        llmMs: llmMs || totalMs,
        yahooMs,
        totalMs,
        holdingsCount,
        error: message,
      })
    );
    return {
      model_id: modelId,
      status: 'error',
      error: message,
    };
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = previewRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation error in preview request',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const db = getDb();
  const payload = parsed.data;

  if (payload.mode === 'manual') {
    try {
      const preview = await validatePortfolioCandidate(
        db,
        {
          title: payload.title,
          prompt_text: payload.prompt_text,
          model_id: payload.model_id,
          model_provider: payload.model_provider,
          web_search_enabled: true,
          generation_mode: 'manual_import',
          market: payload.market,
          holdings: payload.holdings,
        },
        { signal: request.signal }
      );
      await cachePreviewMarketData(db, preview);
      return NextResponse.json({
        previews: [
          {
            model_id: payload.model_id,
            status: 'ok',
            preview: { ...preview, fetched_bars: [] },
          },
        ],
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : 'Manual preview failed',
        },
        { status: 500 }
      );
    }
  }

  const wantsStream =
    request.headers.get('accept')?.includes('text/event-stream') ?? false;

  if (!wantsStream) {
    const previews = await Promise.all(
      payload.models.map((modelId) =>
        runApiModelPreview(db, payload, modelId, request.signal)
      )
    );
    return NextResponse.json({ previews });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const sendEvent = (event: PreviewStreamEvent) => {
        if (closed || request.signal.aborted) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const closeStream = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Stream already closed by client disconnect
        }
      };

      request.signal.addEventListener('abort', closeStream, { once: true });

      try {
        const previews = await Promise.all(
          payload.models.map((modelId) =>
            runApiModelPreview(db, payload, modelId, request.signal, sendEvent)
          )
        );
        sendEvent({ type: 'result', previews });
      } catch (err) {
        if (!isRequestAborted(request.signal, err)) {
          sendEvent({
            type: 'error',
            error:
              err instanceof Error
                ? err.message
                : 'Failed to generate portfolio preview.',
          });
        }
      } finally {
        request.signal.removeEventListener('abort', closeStream);
        closeStream();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
