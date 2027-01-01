import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs, promptGroups } from '@/db/schema';
import { requireUserApiAuth } from '@/lib/auth/user';
import { getUserOpenRouterKeyMeta } from '@/lib/byok/openrouter';
import {
  MAX_ACTIVE_JOBS_PER_USER,
  countActiveJobsForOwner,
  dispatchJobToNeonWorker,
  findActiveDuplicateJob,
  listAdminGenerationJobs,
  serializeGenerationJob,
  type GenerationJobItem,
} from '@/lib/jobs/service';
import { resolveConsumerOpenRouterModel } from '@/lib/llm/discovery';
import {
  SUPPORTED_MARKETS,
  normalizeMarketCode,
} from '@/lib/markets/registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const createMyJobsSchema = z.object({
  prompt_text: z.string().trim().min(5).max(4000),
  models: z.array(z.string().trim().min(1)).min(1).max(4),
  api_models: z.record(z.string().trim().min(1)).optional(),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
  web_search_enabled: z.boolean().default(true),
  prompt_group_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().min(1).max(120).optional(),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const data = await listAdminGenerationJobs(getDb(), 20, {
      ownerUserId: auth.user.id,
    });
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load generation jobs.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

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

  const parsed = createMyJobsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Validation error in generation request.',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const db = getDb();
  const payload = parsed.data;
  const userId = auth.user.id;
  const uniqueModels = Array.from(new Set(payload.models));

  try {
    const keyMeta = await getUserOpenRouterKeyMeta(db, userId);
    if (!keyMeta.connected) {
      return NextResponse.json(
        {
          error: 'Connect your OpenRouter API key before running models.',
          code: 'BYOK_REQUIRED',
        },
        { status: 402, headers: NO_STORE_HEADERS }
      );
    }

    const resolvedModels = uniqueModels.map((modelId) => {
      const resolved = resolveConsumerOpenRouterModel(
        modelId,
        payload.api_models?.[modelId]
      );
      return { modelId, resolved };
    });

    const invalidModel = resolvedModels.find((m) => !m.resolved);
    if (invalidModel) {
      return NextResponse.json(
        {
          error: `Model "${invalidModel.modelId}" is not available for OpenRouter BYOK runs.`,
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (payload.prompt_group_id) {
      const [groupRow] = await db
        .select({
          id: promptGroups.id,
          market: promptGroups.market,
        })
        .from(promptGroups)
        .where(
          and(
            eq(promptGroups.id, payload.prompt_group_id),
            eq(promptGroups.owner_user_id, userId)
          )
        )
        .limit(1);

      if (!groupRow) {
        return NextResponse.json(
          { error: 'Prompt group not found.' },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      if (normalizeMarketCode(groupRow.market) !== payload.market) {
        return NextResponse.json(
          {
            error: `Selected prompt group belongs to ${normalizeMarketCode(groupRow.market)}, not ${payload.market}.`,
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
    }

    const existingActiveByModel = new Map<string, GenerationJobItem>();
    const modelsNeedingInsert: Array<{
      modelId: string;
      apiModel: string;
    }> = [];

    for (const entry of resolvedModels) {
      const resolved = entry.resolved!;
      const dup = await findActiveDuplicateJob(
        db,
        payload.prompt_text,
        resolved.id,
        payload.market,
        userId
      );
      if (dup) {
        existingActiveByModel.set(resolved.id, serializeGenerationJob(dup));
      } else {
        modelsNeedingInsert.push({
          modelId: resolved.id,
          apiModel: resolved.apiModel,
        });
      }
    }

    if (modelsNeedingInsert.length > 0) {
      const activeCount = await countActiveJobsForOwner(db, userId);
      if (activeCount + modelsNeedingInsert.length > MAX_ACTIVE_JOBS_PER_USER) {
        return NextResponse.json(
          {
            error: `You can have at most ${MAX_ACTIVE_JOBS_PER_USER} active jobs running at once (${activeCount} active). Wait for a job to finish or cancel one.`,
            code: 'CONCURRENCY_LIMIT',
          },
          { status: 429, headers: NO_STORE_HEADERS }
        );
      }
    }

    const results: GenerationJobItem[] = [];
    for (const entry of resolvedModels) {
      const resolved = entry.resolved!;
      const dup = existingActiveByModel.get(resolved.id);
      if (dup) {
        results.push(dup);
        continue;
      }

      const derivedIdempotencyKey = payload.idempotency_key
        ? (() => {
            const raw = `user:${userId}:${payload.idempotency_key}:${resolved.id}`;
            return raw.length <= 120
              ? raw
              : `userbatch:${createHash('sha256').update(raw).digest('hex')}`;
          })()
        : null;

      if (derivedIdempotencyKey) {
        const [byKey] = await db
          .select()
          .from(generationJobs)
          .where(
            and(
              eq(generationJobs.idempotency_key, derivedIdempotencyKey),
              eq(generationJobs.owner_user_id, userId)
            )
          )
          .limit(1);
        if (byKey) {
          results.push(serializeGenerationJob(byKey));
          continue;
        }
      }

      const [inserted] = await db
        .insert(generationJobs)
        .values({
          idempotency_key: derivedIdempotencyKey,
          prompt_group_id: payload.prompt_group_id ?? null,
          owner_user_id: userId,
          billing_source: 'byok',
          market: payload.market,
          prompt_text: payload.prompt_text,
          model_id: resolved.id,
          provider: 'openrouter',
          api_model: resolved.apiModel,
          web_search_enabled: payload.web_search_enabled,
          status: 'queued',
          progress_stage: 'Queued for worker...',
        })
        .onConflictDoNothing({ target: generationJobs.idempotency_key })
        .returning();

      if (!inserted && derivedIdempotencyKey) {
        const [existingOnRace] = await db
          .select()
          .from(generationJobs)
          .where(
            and(
              eq(generationJobs.idempotency_key, derivedIdempotencyKey),
              eq(generationJobs.owner_user_id, userId)
            )
          )
          .limit(1);
        if (existingOnRace) {
          results.push(serializeGenerationJob(existingOnRace));
          continue;
        }
      }

      if (!inserted) {
        throw new Error(`Failed to enqueue job for ${resolved.id}`);
      }

      const dispatchRes = await dispatchJobToNeonWorker(inserted.id, 'start');
      if (!dispatchRes.ok) {
        const [failedRow] = await db
          .update(generationJobs)
          .set({
            status: 'failed',
            progress_stage: 'Dispatch failed',
            completed_at: new Date(),
            error_code: 'DISPATCH_FAILED',
            error_message: dispatchRes.error,
          })
          .where(
            and(
              eq(generationJobs.id, inserted.id),
              eq(generationJobs.owner_user_id, userId)
            )
          )
          .returning();
        results.push(serializeGenerationJob(failedRow ?? inserted));
      } else {
        results.push(serializeGenerationJob(inserted));
      }
    }

    return NextResponse.json(
      { jobs: results },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to enqueue generation job.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
