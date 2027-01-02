import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import {
  GENERATION_MODES,
  PROMPT_GROUP_POLARITIES,
  PROMPT_GROUP_VISIBILITIES,
  REASONING_TYPES,
  REJECTION_REASON_CODES,
  generationJobs,
  promptGroups,
} from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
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
import { SUPPORTED_MARKETS } from '@/lib/markets/registry';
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
    source_job_id: z.string().uuid().optional().nullable(),
    title: z.string().trim().min(1).max(140),
    prompt_text: z.string().trim().min(1),
    model_id: z.string().trim().min(1),
    model_provider: z.string().trim().min(1),
    web_search_enabled: z.boolean().default(true),
    generation_mode: z.enum(GENERATION_MODES),
    market: z.enum(SUPPORTED_MARKETS).default('IN'),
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
    methodology_notes: z.array(z.string().trim().min(1).max(240)).max(8).optional().nullable(),
    reasoning_trace: z.string().max(100_000).optional().nullable(),
    reasoning_type: z.enum(REASONING_TYPES).optional().nullable(),
    cited_sources: z
      .array(
        z.object({
          url: z.string().trim().min(1),
          title: z.string().optional(),
          domain: z.string().optional(),
          excerpt: z.string().optional(),
          cited: z.boolean().optional(),
        })
      )
      .max(100)
      .optional()
      .nullable(),
    search_queries: z.array(z.string().trim().min(1).max(500)).max(50).optional().nullable(),
    excluded_candidates: z
      .array(
        z.object({
          symbol: z.string().trim().min(1).max(30),
          reason: z.string().trim().min(1).max(200),
        })
      )
      .max(6)
      .optional()
      .nullable(),
    limitations: z
      .array(z.string().trim().min(1).max(240))
      .max(4)
      .optional()
      .nullable(),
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
          weight_rationale: z.string().max(240).optional().nullable(),
          source_urls: z.array(z.string()).max(4).optional().nullable(),
        })
      )
      .min(1)
      .max(250),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const h of data.holdings) {
      const sym = normalizeMarketTicker(h.symbol, data.market);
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
        message: `Duplicate ${data.market === 'US' ? 'US' : 'NSE'} symbols in lock payload: ${duplicates.join(', ')}`,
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

    // Hydrate authoritative dossier artifacts from generation_jobs when locking from a job preview
    let jobDossier: {
      methodology_notes?: string[] | null;
      reasoning_trace?: string | null;
      reasoning_type?: 'raw' | 'summary' | null;
      cited_sources?: ReturnType<typeof normalizeCitedSources> | null;
      search_queries?: string[] | null;
      excluded_candidates?: ReturnType<typeof sanitizeExcludedCandidates> | null;
      limitations?: string[] | null;
    } = {};
    if (parsed.data.source_job_id) {
      const [jobRow] = await db
        .select({
          methodology_notes: generationJobs.methodology_notes,
          reasoning_trace: generationJobs.reasoning_trace,
          reasoning_type: generationJobs.reasoning_type,
          cited_sources: generationJobs.cited_sources,
          search_queries: generationJobs.search_queries,
          search_queries_json: generationJobs.search_queries_json,
          excluded_candidates: generationJobs.excluded_candidates,
          limitations: generationJobs.limitations,
        })
        .from(generationJobs)
        .where(eq(generationJobs.id, parsed.data.source_job_id))
        .limit(1);
      if (jobRow) {
        const mergedQueries = Array.from(
          new Set([
            ...(Array.isArray(jobRow.search_queries) ? jobRow.search_queries : []),
            ...(Array.isArray(jobRow.search_queries_json)
              ? jobRow.search_queries_json
              : []),
          ])
        );
        jobDossier = {
          methodology_notes: sanitizeMethodologyNotes(jobRow.methodology_notes) ?? null,
          reasoning_trace: jobRow.reasoning_trace?.trim() || null,
          reasoning_type: jobRow.reasoning_trace?.trim()
            ? (jobRow.reasoning_type ?? null)
            : null,
          cited_sources:
            Array.isArray(jobRow.cited_sources) && jobRow.cited_sources.length > 0
              ? normalizeCitedSources(jobRow.cited_sources)
              : null,
          search_queries: mergedQueries.length > 0 ? mergedQueries : null,
          excluded_candidates:
            sanitizeExcludedCandidates(jobRow.excluded_candidates) ?? null,
          limitations: sanitizeLimitations(jobRow.limitations) ?? null,
        };
      }
    }

    const sanitizedPayloadSources = parsed.data.cited_sources
      ? normalizeCitedSources(parsed.data.cited_sources)
      : null;
    const effectiveSources =
      jobDossier.cited_sources && jobDossier.cited_sources.length > 0
        ? jobDossier.cited_sources
        : sanitizedPayloadSources && sanitizedPayloadSources.length > 0
          ? sanitizedPayloadSources
          : null;
    const selectedSymbolSet = new Set(
      parsed.data.holdings
        .map((h) => normalizeMarketTicker(h.symbol, parsed.data.market))
        .filter(Boolean)
    );

    let explicitUniverseLabel =
      parsed.data.new_prompt_group?.universe_label ?? null;
    if (!explicitUniverseLabel && parsed.data.prompt_group_id) {
      const [groupRow] = await db
        .select({ universe_label: promptGroups.universe_label })
        .from(promptGroups)
        .where(eq(promptGroups.id, parsed.data.prompt_group_id))
        .limit(1);
      explicitUniverseLabel = groupRow?.universe_label ?? null;
    }

    const preview = await prepareLockPreviewFromSnapshot(db, {
      ...parsed.data,
      universe_label: explicitUniverseLabel,
      holdings: parsed.data.holdings.map((h) => ({
        ...h,
        weight_rationale: sanitizeWeightRationale(h.weight_rationale) ?? null,
        source_urls: effectiveSources
          ? sanitizeHoldingSourceUrls(h.source_urls, effectiveSources)
          : sanitizeHoldingSourceUrls(h.source_urls),
      })),
      methodology_notes:
        jobDossier.methodology_notes ??
        sanitizeMethodologyNotes(parsed.data.methodology_notes) ??
        null,
      reasoning_trace:
        jobDossier.reasoning_trace ?? parsed.data.reasoning_trace ?? null,
      reasoning_type:
        jobDossier.reasoning_type ?? parsed.data.reasoning_type ?? null,
      cited_sources: effectiveSources,
      search_queries:
        jobDossier.search_queries ?? parsed.data.search_queries ?? null,
      excluded_candidates:
        sanitizeExcludedCandidates(
          jobDossier.excluded_candidates ?? parsed.data.excluded_candidates,
          selectedSymbolSet
        ) ?? null,
      limitations:
        jobDossier.limitations ??
        sanitizeLimitations(parsed.data.limitations) ??
        null,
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
          { status: 422 }
        );
      }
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
    // Non-blocking immediate enrichment for any newly locked tickers missing metadata/fundamentals
    const lockMarket = preview.market ?? parsed.data.market;
    await syncTickerMetadata(
      db,
      preview.valid_holdings.map((h) => h.yf_ticker),
      { market: lockMarket }
    ).catch((err) => {
      console.warn(
        JSON.stringify({
          event: 'post_lock_metadata_error',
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
          market: lockMarket,
        })),
        { maxBatch: 50, timeoutMs: 6_000 }
      ),
      new Promise<void>((resolve) => setTimeout(resolve, 15_000)),
    ]).catch((err) => {
      console.warn(
        JSON.stringify({
          event: 'post_lock_fundamentals_error',
          slug: locked.slug,
          error: err instanceof Error ? err.message : String(err ?? ''),
        })
      );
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
    if (err instanceof OutOfUniverseTickersError) {
      return NextResponse.json(
        {
          error: err.code,
          message: err.message,
          violations: err.violations,
        },
        { status: 422 }
      );
    }
    const message =
      err instanceof Error ? err.message : 'Failed to lock portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
