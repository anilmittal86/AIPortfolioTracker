import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { GENERATION_MODES } from '@/db/schema';
import { lockValidatedPortfolio } from '@/lib/portfolios/service';
import { validatePortfolioCandidate } from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const lockRequestSchema = z.object({
  title: z.string().trim().min(2).max(140),
  prompt_text: z.string().trim().min(3),
  model_id: z.string().trim().min(1),
  model_provider: z.string().trim().min(1),
  web_search_enabled: z.boolean().default(true),
  generation_mode: z.enum(GENERATION_MODES),
  target_universe: z.string().trim().min(2),
  benchmark_symbol: z.string().trim().optional(),
  reconcile_mode: z.enum(['strict', 'normalize']).default('strict'),
  holdings: z
    .array(
      z.object({
        symbol: z.string().trim().min(1),
        weight_pct: z.coerce.number().positive().max(100),
        rationale: z.string().trim().min(1),
      })
    )
    .min(1)
    .max(250),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = lockRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation error in lock payload',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const db = getDb();
    const preview = await validatePortfolioCandidate(db, parsed.data);
    if (!preview.can_lock) {
      return NextResponse.json(
        {
          error:
            preview.blocking_errors[0] ??
            'Portfolio failed pre-lock validation',
          preview,
        },
        { status: 422 }
      );
    }

    const locked = await lockValidatedPortfolio(db, preview);
    return NextResponse.json({ portfolio: locked, preview }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to lock portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
