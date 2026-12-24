import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { clearDiscoveryCache } from '@/lib/llm/discovery';
import {
  formatProviderErrorMessage,
  generatePortfolioWithLlm,
} from '@/lib/llm/router';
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
});

const manualPreviewSchema = z.object({
  mode: z.literal('manual'),
  title: z.string().trim().min(1).max(140),
  prompt_text: z.string().trim().min(1),
  model_id: z.string().trim().min(1),
  model_provider: z.string().trim().default('manual'),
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

export async function POST(request: NextRequest): Promise<NextResponse> {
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
      const preview = await validatePortfolioCandidate(db, {
        title: payload.title,
        prompt_text: payload.prompt_text,
        model_id: payload.model_id,
        model_provider: payload.model_provider,
        web_search_enabled: true,
        generation_mode: 'manual_import',
        holdings: payload.holdings,
      });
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

  const previews: PreviewItemResponse[] = await Promise.all(
    payload.models.map(async (modelId): Promise<PreviewItemResponse> => {
      const startedAt = Date.now();
      let llmMs = 0;
      let yahooMs = 0;
      let holdingsCount = 0;
      let resolvedWebSearch = payload.web_search_enabled;

      try {
        const llmStart = Date.now();
        const llmRes = await generatePortfolioWithLlm({
          promptText: payload.prompt_text,
          modelId,
          provider: payload.providers?.[modelId],
          apiModel: payload.api_models?.[modelId],
          webSearchEnabled: payload.web_search_enabled,
        });
        llmMs = Date.now() - llmStart;
        holdingsCount = llmRes.holdings.length;
        resolvedWebSearch = llmRes.webSearchEnabled;

        const yahooStart = Date.now();
        const preview = await validatePortfolioCandidate(db, {
          title: llmRes.title,
          prompt_text: payload.prompt_text,
          model_id: llmRes.modelId,
          model_provider: llmRes.modelProvider,
          web_search_enabled: llmRes.webSearchEnabled,
          generation_mode: 'api_web_search',
          holdings: llmRes.holdings,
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
    })
  );

  return NextResponse.json({ previews });
}
