import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { GENERATION_MODES, REJECTION_REASON_CODES } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import {
  lockValidatedPortfolio,
  prepareLockPreviewFromSnapshot,
} from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const lockRequestSchema = z.object({
  title: z.string().trim().min(1).max(140),
  prompt_text: z.string().trim().min(1),
  model_id: z.string().trim().min(1),
  model_provider: z.string().trim().min(1),
  web_search_enabled: z.boolean().default(true),
  generation_mode: z.enum(GENERATION_MODES),
  t0_price_date: z.string().trim().optional().nullable(),
  benchmark_symbol: z.string().trim().optional(),
  benchmark_entry_price: z.coerce.number().positive().optional().nullable(),
  rejected_symbols: z
    .array(
      z.object({
        symbol: z.string(),
        weight_pct: z.coerce.number(),
        reason: z.string(),
        reason_code: z.enum(REJECTION_REASON_CODES).optional(),
      })
    )
    .optional(),
  holdings: z
    .array(
      z.object({
        symbol: z.string().trim().min(1),
        yf_ticker: z.string().trim().optional(),
        company_name: z.string().trim().optional(),
        weight_pct: z.coerce.number().positive().max(100),
        entry_price: z.coerce.number().positive().optional(),
        units: z.coerce.number().positive().optional(),
        rationale: z.string().trim().min(1).default('Model selection'),
      })
    )
    .min(1)
    .max(250),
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
    const preview = await prepareLockPreviewFromSnapshot(db, parsed.data);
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
    revalidatePortfoliosCache(locked.slug);
    return NextResponse.json({ portfolio: locked, preview }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to lock portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
