import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  dispatchJobToNeonWorker,
  findActiveDuplicateJob,
  listAdminGenerationJobs,
  serializeGenerationJob,
  type GenerationJobItem,
} from '@/lib/jobs/service';
import { resolveModelAndProvider } from '@/lib/llm/router';
import { SUPPORTED_MARKETS } from '@/lib/markets/registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createJobsSchema = z.object({
  prompt_text: z.string().trim().min(5).max(4000),
  models: z.array(z.string().trim().min(1)).min(1).max(4),
  providers: z
    .record(z.enum(['google', 'anthropic', 'openrouter', 'openai']))
    .optional(),
  api_models: z.record(z.string().trim().min(1)).optional(),
  web_search_enabled: z.boolean().default(true),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
  prompt_group_id: z.string().uuid().optional().nullable(),
  submission_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().min(1).max(120).optional(),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const data = await listAdminGenerationJobs(getDb(), 20);
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load generation jobs',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = createJobsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation error in job request',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const db = getDb();
  const payload = parsed.data;
  const uniqueModels = Array.from(new Set(payload.models));
  const createdOrExisting: GenerationJobItem[] = [];

  try {
    for (const modelId of uniqueModels) {
      const existingActive = await findActiveDuplicateJob(
        db,
        payload.prompt_text,
        modelId,
        payload.market
      );
      if (existingActive) {
        createdOrExisting.push(serializeGenerationJob(existingActive));
        continue;
      }

      const derivedIdempotencyKey = payload.idempotency_key
        ? (() => {
            if (uniqueModels.length === 1) return payload.idempotency_key;
            const raw = `${payload.idempotency_key}:${modelId}`;
            return raw.length <= 120
              ? raw
              : `batch:${createHash('sha256').update(raw).digest('hex')}`;
          })()
        : null;

      if (derivedIdempotencyKey) {
        const [byKey] = await db
          .select()
          .from(generationJobs)
          .where(eq(generationJobs.idempotency_key, derivedIdempotencyKey))
          .limit(1);
        if (byKey) {
          createdOrExisting.push(serializeGenerationJob(byKey));
          continue;
        }
      }

      const { provider, apiModel } = resolveModelAndProvider(
        modelId,
        payload.providers?.[modelId],
        payload.api_models?.[modelId]
      );

      const [inserted] = await db
        .insert(generationJobs)
        .values({
          idempotency_key: derivedIdempotencyKey,
          prompt_group_id: payload.prompt_group_id ?? null,
          submission_id: payload.submission_id ?? null,
          market: payload.market,
          prompt_text: payload.prompt_text,
          model_id: modelId,
          provider,
          api_model: apiModel,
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
          .where(eq(generationJobs.idempotency_key, derivedIdempotencyKey))
          .limit(1);
        if (existingOnRace) {
          createdOrExisting.push(serializeGenerationJob(existingOnRace));
          continue;
        }
      }

      if (!inserted) {
        throw new Error(`Failed to enqueue generation job for ${modelId}`);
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
          .where(eq(generationJobs.id, inserted.id))
          .returning();
        createdOrExisting.push(serializeGenerationJob(failedRow ?? inserted));
      } else {
        createdOrExisting.push(serializeGenerationJob(inserted));
      }
    }

    return NextResponse.json(
      { jobs: createdOrExisting },
      { status: 202, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to enqueue generation job',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const db = getDb();
    const deleted = await db
      .delete(generationJobs)
      .where(
        inArray(generationJobs.status, ['completed', 'failed', 'cancelled'])
      )
      .returning({ id: generationJobs.id });

    return NextResponse.json(
      { deleted_count: deleted.length },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to clear finished jobs',
      },
      { status: 500 }
    );
  }
}
