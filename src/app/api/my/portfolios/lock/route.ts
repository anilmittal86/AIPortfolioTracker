import { and, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import {
  PROMPT_GROUP_POLARITIES,
  REJECTION_REASON_CODES,
  generationJobs,
  portfolios,
  promptGroups,
} from '@/db/schema';
import { requireUserApiAuth } from '@/lib/auth/user';
import {
  normalizeCitedSources,
  sanitizeExcludedCandidates,
  sanitizeHoldingSourceUrls,
  sanitizeLimitations,
  sanitizeMethodologyNotes,
  sanitizeWeightRationale,
} from '@/lib/llm/dossier';
import { syncTickerMetadata } from '@/lib/market-data/metadata';
import { refreshStaleFundamentals } from '@/lib/market/fundamentals';
import { OutOfUniverseTickersError } from '@/lib/market/index-constituents';
import { normalizeMarketTicker } from '@/lib/market-data/yahoo';
import { normalizeMarketCode } from '@/lib/markets/registry';
import {
  lockValidatedPortfolio,
  prepareLockPreviewFromSnapshot,
} from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const myLockRequestSchema = z.object({
  generation_job_id: z.string().uuid(),
  title: z.string().trim().min(1).max(140),
  prompt_group_id: z.string().uuid().optional().nullable(),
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
    })
    .optional()
    .nullable(),
  t0_price_date: z.string().trim().optional().nullable(),
  benchmark_symbol: z.string().trim().optional(),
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
        rationale: z.string().trim().min(1).default('Model selection'),
        weight_rationale: z.string().max(240).optional().nullable(),
        source_urls: z.array(z.string()).max(4).optional().nullable(),
      })
    )
    .min(1)
    .max(250),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = myLockRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Validation error in lock payload.',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const db = getDb();
  const userId = auth.user.id;
  const payload = parsed.data;

  try {
    const [jobRow] = await db
      .select()
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.id, payload.generation_job_id),
          eq(generationJobs.owner_user_id, userId)
        )
      )
      .limit(1);

    if (!jobRow) {
      return NextResponse.json(
        { error: 'Generation job not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (jobRow.status !== 'completed') {
      return NextResponse.json(
        {
          error: `Job must be completed before locking (current status: "${jobRow.status}").`,
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const [alreadyLocked] = await db
      .select({ id: portfolios.id, slug: portfolios.slug })
      .from(portfolios)
      .where(eq(portfolios.generation_job_id, jobRow.id))
      .limit(1);

    if (alreadyLocked) {
      return NextResponse.json(
        {
          error: 'This generation job has already been locked as a portfolio.',
          slug: alreadyLocked.slug,
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const jobMarket = normalizeMarketCode(jobRow.market);
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const h of payload.holdings) {
      const sym = normalizeMarketTicker(h.symbol, jobMarket);
      if (!sym) continue;
      if (seen.has(sym)) {
        if (!duplicates.includes(sym)) duplicates.push(sym);
      } else {
        seen.add(sym);
      }
    }
    if (duplicates.length > 0) {
      return NextResponse.json(
        {
          error: `Duplicate symbols in lock payload: ${duplicates.join(', ')}`,
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const targetGroupId =
      payload.prompt_group_id ?? jobRow.prompt_group_id ?? null;
    let resolvedUniverseLabel = payload.new_prompt_group?.universe_label ?? null;
    if (targetGroupId) {
      const [groupRow] = await db
        .select({
          id: promptGroups.id,
          market: promptGroups.market,
          universe_label: promptGroups.universe_label,
        })
        .from(promptGroups)
        .where(
          and(
            eq(promptGroups.id, targetGroupId),
            eq(promptGroups.owner_user_id, userId)
          )
        )
        .limit(1);
      if (!groupRow) {
        return NextResponse.json(
          { error: 'Selected prompt group was not found.' },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }
      if (normalizeMarketCode(groupRow.market) !== jobMarket) {
        return NextResponse.json(
          {
            error: `Selected prompt group belongs to ${normalizeMarketCode(groupRow.market)}, not ${jobMarket}.`,
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      resolvedUniverseLabel = groupRow.universe_label ?? resolvedUniverseLabel;
    }

    const mergedQueries = Array.from(
      new Set([
        ...(Array.isArray(jobRow.search_queries) ? jobRow.search_queries : []),
        ...(Array.isArray(jobRow.search_queries_json)
          ? jobRow.search_queries_json
          : []),
      ])
    );

    const effectiveSources =
      Array.isArray(jobRow.cited_sources) && jobRow.cited_sources.length > 0
        ? normalizeCitedSources(jobRow.cited_sources)
        : null;

    const preview = await prepareLockPreviewFromSnapshot(db, {
      title: payload.title,
      prompt_text: jobRow.prompt_text,
      model_id: jobRow.model_id,
      model_provider: 'openrouter',
      web_search_enabled: jobRow.web_search_enabled,
      generation_mode: 'api_web_search',
      market: jobMarket,
      universe_label: resolvedUniverseLabel,
      t0_price_date: payload.t0_price_date ?? null,
      benchmark_symbol: payload.benchmark_symbol,
      rejected_symbols: payload.rejected_symbols,
      holdings: payload.holdings.map((h) => ({
        ...h,
        weight_rationale: sanitizeWeightRationale(h.weight_rationale) ?? null,
        source_urls: effectiveSources
          ? sanitizeHoldingSourceUrls(h.source_urls, effectiveSources)
          : sanitizeHoldingSourceUrls(h.source_urls),
      })),
      methodology_notes: sanitizeMethodologyNotes(jobRow.methodology_notes) ?? null,
      reasoning_trace: jobRow.reasoning_trace?.trim() || null,
      reasoning_type: jobRow.reasoning_trace?.trim()
        ? (jobRow.reasoning_type ?? null)
        : null,
      cited_sources: effectiveSources,
      search_queries: mergedQueries.length > 0 ? mergedQueries : null,
      excluded_candidates:
        sanitizeExcludedCandidates(jobRow.excluded_candidates, seen) ?? null,
      limitations: sanitizeLimitations(jobRow.limitations) ?? null,
    });

    if (!preview.can_lock) {
      if (
        preview.universeCheck?.status === 'failed' &&
        preview.universeCheck.indexLabel
      ) {
        return NextResponse.json(
          {
            error: 'OUT_OF_UNIVERSE_TICKERS',
            message: `Cannot lock: ${preview.universeCheck.violations.length} ticker(s) are not constituents of ${preview.universeCheck.indexLabel}.`,
            violations: preview.universeCheck.violations,
            preview,
          },
          { status: 422, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        {
          error:
            preview.blocking_errors[0] ??
            'Portfolio failed pre-lock validation.',
          preview,
        },
        { status: 422, headers: NO_STORE_HEADERS }
      );
    }

    const locked = await lockValidatedPortfolio(db, preview, {
      owner_user_id: userId,
      generation_job_id: jobRow.id,
      billing_source: 'byok',
      prompt_group_id: targetGroupId,
      new_prompt_group: targetGroupId
        ? null
        : payload.new_prompt_group
          ? {
              ...payload.new_prompt_group,
              initialVisibility: 'hidden',
              market: jobMarket,
            }
          : {
              display_title: preview.title,
              initialVisibility: 'hidden',
              market: jobMarket,
            },
    });

    await syncTickerMetadata(
      db,
      preview.valid_holdings.map((h) => h.yf_ticker),
      { market: jobMarket }
    ).catch((err) => {
      console.warn(
        JSON.stringify({
          event: 'my_post_lock_metadata_error',
          slug: locked.slug,
          error: err instanceof Error ? err.message : String(err ?? ''),
        })
      );
    });
    await Promise.race([
      refreshStaleFundamentals(
        db,
        preview.valid_holdings.map((h) => ({
          yfTicker: h.yf_ticker,
          market: jobMarket,
        })),
        { maxBatch: 50, timeoutMs: 6_000 }
      ),
      new Promise<void>((resolve) => setTimeout(resolve, 15_000)),
    ]).catch((err) => {
      console.warn(
        JSON.stringify({
          event: 'my_post_lock_fundamentals_error',
          slug: locked.slug,
          error: err instanceof Error ? err.message : String(err ?? ''),
        })
      );
    });

    return NextResponse.json(
      { portfolio: locked, preview },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if (err instanceof OutOfUniverseTickersError) {
      return NextResponse.json(
        {
          error: err.code,
          message: err.message,
          violations: err.violations,
        },
        { status: 422, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to lock portfolio.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
