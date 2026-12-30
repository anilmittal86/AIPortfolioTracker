import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import {
  GENERATION_MODES,
  PROMPT_GROUP_POLARITIES,
  PROMPT_GROUP_VISIBILITIES,
  REJECTION_REASON_CODES,
} from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { toNseSymbol } from '@/lib/market-data/yahoo';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import {
  findRecentDuplicatePortfolio,
  lockValidatedPortfolio,
  prepareLockPreviewFromSnapshot,
  type LockedPortfolioSummary,
} from '@/lib/portfolios/service';
import type { PortfolioValidationPreview } from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const IDEMPOTENCY_TTL_MS = 120_000;
const recentLockKeys = new Map<
  string,
  {
    expiresAt: number;
    portfolio: LockedPortfolioSummary;
    preview: PortfolioValidationPreview;
  }
>();

function pruneExpiredLockKeys(now: number): void {
  if (recentLockKeys.size < 64) return;
  for (const [k, v] of recentLockKeys.entries()) {
    if (v.expiresAt <= now) recentLockKeys.delete(k);
  }
}

const lockRequestSchema = z
  .object({
    idempotency_key: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(140),
    prompt_text: z.string().trim().min(1),
    model_id: z.string().trim().min(1),
    model_provider: z.string().trim().min(1),
    web_search_enabled: z.boolean().default(true),
    generation_mode: z.enum(GENERATION_MODES),
    prompt_group_id: z.string().uuid().optional().nullable(),
    initialVisibility: z.enum(PROMPT_GROUP_VISIBILITIES).optional(),
    new_prompt_group: z
      .object({
        display_title: z.string().trim().min(1).max(160),
        universe_label: z.string().trim().max(60).optional().nullable(),
        target_stock_count: z.coerce
          .number()
          .int()
          .positive()
          .max(500)
          .optional()
          .nullable(),
        polarity: z.enum(PROMPT_GROUP_POLARITIES).optional(),
        initialVisibility: z.enum(PROMPT_GROUP_VISIBILITIES).optional(),
      })
      .optional()
      .nullable(),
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
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const h of data.holdings) {
      const sym = toNseSymbol(h.symbol);
      if (!sym) continue;
      if (seen.has(sym)) {
        if (!duplicates.includes(sym)) duplicates.push(sym);
      } else {
        seen.add(sym);
      }
    }
    if (duplicates.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['holdings'],
        message: `Duplicate NSE symbols in lock payload: ${duplicates.join(', ')}`,
      });
    }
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
    const firstIssue = parsed.error.issues[0]?.message;
    return NextResponse.json(
      {
        error: firstIssue || 'Validation error in lock payload',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const now = Date.now();
  pruneExpiredLockKeys(now);
  const idempotencyKey = parsed.data.idempotency_key;
  if (idempotencyKey) {
    const hit = recentLockKeys.get(idempotencyKey);
    if (hit && hit.expiresAt > now) {
      return NextResponse.json(
        { portfolio: hit.portfolio, preview: hit.preview, duplicate: true },
        { status: 200 }
      );
    }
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

    const recentExisting = await findRecentDuplicatePortfolio(
      db,
      preview,
      IDEMPOTENCY_TTL_MS
    );
    if (recentExisting) {
      if (idempotencyKey) {
        recentLockKeys.set(idempotencyKey, {
          expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
          portfolio: recentExisting,
          preview,
        });
      }
      return NextResponse.json(
        { portfolio: recentExisting, preview, duplicate: true },
        { status: 200 }
      );
    }

    const newGroupPayload = parsed.data.new_prompt_group
      ? {
          ...parsed.data.new_prompt_group,
          initialVisibility:
            parsed.data.new_prompt_group.initialVisibility ??
            parsed.data.initialVisibility ??
            'hidden',
        }
      : parsed.data.prompt_group_id
        ? null
        : {
            display_title: preview.title,
            initialVisibility: parsed.data.initialVisibility ?? 'hidden',
          };

    const locked = await lockValidatedPortfolio(db, preview, {
      prompt_group_id: parsed.data.prompt_group_id ?? null,
      new_prompt_group: newGroupPayload,
    });
    if (idempotencyKey) {
      recentLockKeys.set(idempotencyKey, {
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
        portfolio: locked,
        preview,
      });
    }
    revalidatePortfoliosCache(locked.slug);
    return NextResponse.json({ portfolio: locked, preview }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to lock portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
