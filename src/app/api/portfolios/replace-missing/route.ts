import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  formatProviderErrorMessage,
  generateReplacementHoldingsWithLlm,
} from '@/lib/llm/router';
import { SUPPORTED_MARKETS } from '@/lib/markets/registry';
import { verifyReplacementCandidates } from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const replaceMissingSchema = z.object({
  prompt_text: z.string().trim().min(5),
  model_id: z.string().trim().min(1),
  provider: z.enum(['google', 'anthropic', 'openrouter', 'openai']).optional(),
  api_model: z.string().trim().min(1).optional(),
  web_search_enabled: z.boolean().default(true),
  missing_count: z.coerce.number().int().min(1).max(5),
  exclude_symbols: z.array(z.string().trim().min(1)).max(300).default([]),
  benchmark_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = replaceMissingSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation error in replace-missing request',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  try {
    const llmRes = await generateReplacementHoldingsWithLlm({
      promptText: payload.prompt_text,
      modelId: payload.model_id,
      market: payload.market,
      provider: payload.provider,
      apiModel: payload.api_model,
      webSearchEnabled: payload.web_search_enabled,
      missingCount: payload.missing_count,
      excludeSymbols: payload.exclude_symbols,
    });

    const verifiedRes = await verifyReplacementCandidates(getDb(), {
      candidates: llmRes.holdings,
      excludeSymbols: payload.exclude_symbols,
      benchmarkDate: payload.benchmark_date,
      market: payload.market,
    });

    return NextResponse.json({
      holdings: verifiedRes.verified_holdings,
      rejected_symbols: verifiedRes.rejected_symbols,
      ...(llmRes.note ? { note: llmRes.note } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: formatProviderErrorMessage(err) },
      { status: 500 }
    );
  }
}
