import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generatePortfolioWithLlm } from '@/lib/llm/router';
import {
  validatePortfolioCandidate,
  type PortfolioValidationPreview,
} from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const holdingInputSchema = z.object({
  symbol: z.string().trim().min(1),
  weight_pct: z.coerce.number().positive().max(100),
  rationale: z.string().trim().min(1).default('Manual thesis'),
});

const apiPreviewSchema = z.object({
  mode: z.literal('api'),
  prompt_text: z.string().trim().min(5),
  target_universe: z.string().trim().min(2).default('NIFTY 500'),
  benchmark_symbol: z.string().trim().optional(),
  web_search_enabled: z.boolean().default(true),
  models: z.array(z.string().trim().min(1)).min(1).max(4),
  screener_csv_text: z.string().optional(),
  reconcile_mode: z.enum(['strict', 'normalize']).default('strict'),
});

const manualPreviewSchema = z.object({
  mode: z.literal('manual'),
  title: z.string().trim().min(2).max(140),
  prompt_text: z.string().trim().min(3),
  model_id: z.string().trim().min(1),
  model_provider: z.string().trim().default('manual'),
  target_universe: z.string().trim().min(2).default('NIFTY 500'),
  benchmark_symbol: z.string().trim().optional(),
  web_search_enabled: z.boolean().default(false),
  holdings: z.array(holdingInputSchema).min(1).max(250),
  reconcile_mode: z.enum(['strict', 'normalize']).default('strict'),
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
      llm_meta?: {
        api_model_used: string;
        attempts: number;
        concise_rationale_enforced: boolean;
        screener_dataset_hash: string | null;
      };
    }
  | {
      model_id: string;
      status: 'error';
      error: string;
    };

export async function POST(request: NextRequest): Promise<NextResponse> {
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
        web_search_enabled: payload.web_search_enabled,
        generation_mode: 'manual_import',
        target_universe: payload.target_universe,
        benchmark_symbol: payload.benchmark_symbol,
        holdings: payload.holdings,
        reconcile_mode: payload.reconcile_mode,
      });
      const item: PreviewItemResponse = {
        model_id: payload.model_id,
        status: 'ok',
        preview,
      };
      return NextResponse.json({ previews: [item] });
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
      try {
        const llmRes = await generatePortfolioWithLlm({
          promptText: payload.prompt_text,
          targetUniverse: payload.target_universe,
          modelId,
          webSearchEnabled: payload.web_search_enabled,
          screenerCsvText: payload.screener_csv_text,
        });

        const preview = await validatePortfolioCandidate(db, {
          title: llmRes.title,
          prompt_text: payload.prompt_text,
          model_id: llmRes.modelId,
          model_provider: llmRes.modelProvider,
          web_search_enabled: llmRes.webSearchEnabled,
          generation_mode: llmRes.generationMode,
          target_universe: payload.target_universe,
          benchmark_symbol: payload.benchmark_symbol,
          holdings: llmRes.holdings,
          reconcile_mode: payload.reconcile_mode,
        });

        return {
          model_id: modelId,
          status: 'ok',
          preview,
          llm_meta: {
            api_model_used: llmRes.apiModelUsed,
            attempts: llmRes.attempts,
            concise_rationale_enforced: llmRes.conciseRationaleEnforced,
            screener_dataset_hash: llmRes.screenerDatasetHash,
          },
        };
      } catch (err) {
        return {
          model_id: modelId,
          status: 'error',
          error:
            err instanceof Error ? err.message : 'Model generation failed',
        };
      }
    })
  );

  return NextResponse.json({ previews });
}
