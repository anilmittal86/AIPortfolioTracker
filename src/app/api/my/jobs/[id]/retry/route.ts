import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireUserApiAuth } from '@/lib/auth/user';
import { getUserOpenRouterKeyMeta } from '@/lib/byok/openrouter';
import {
  dispatchJobToNeonWorker,
  serializeGenerationJob,
} from '@/lib/jobs/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const idSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid job ID' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const db = getDb();
    const userId = auth.user.id;
    const [existing] = await db
      .select()
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.id, id),
          eq(generationJobs.owner_user_id, userId)
        )
      )
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: 'Job not found' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (existing.status !== 'failed' && existing.status !== 'cancelled') {
      return NextResponse.json(
        { error: `Job cannot be retried from status "${existing.status}".` },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const wasTruncated =
      existing.error_code === 'MAX_TOKENS' ||
      existing.finish_reason === 'MAX_TOKENS' ||
      existing.finish_reason === 'length';
    const hasSavedRaw =
      Boolean(existing.raw_llm_output?.trim()) && !wasTruncated;

    // Verify the user still has a connected OpenRouter key before dispatching BYOK retries
    const keyMeta = await getUserOpenRouterKeyMeta(db, userId);
    if (!keyMeta.connected) {
      return NextResponse.json(
        {
          error: 'Connect your OpenRouter API key before retrying this job.',
          code: 'BYOK_REQUIRED',
        },
        { status: 402, headers: NO_STORE_HEADERS }
      );
    }

    const [prepared] = await db
      .update(generationJobs)
      .set({
        cancel_requested: false,
        error_code: null,
        error_message: null,
        completed_at: null,
        heartbeat_at: new Date(),
        progress_stage: hasSavedRaw
          ? 'Resuming from saved LLM output...'
          : 'Queued for retry...',
      })
      .where(
        and(
          eq(generationJobs.id, id),
          eq(generationJobs.owner_user_id, userId),
          inArray(generationJobs.status, ['failed', 'cancelled'])
        )
      )
      .returning();

    if (!prepared) {
      return NextResponse.json(
        { error: 'Job status changed concurrently; refresh and retry.' },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const dispatchRes = await dispatchJobToNeonWorker(id, 'retry_from_stage');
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
            eq(generationJobs.id, id),
            eq(generationJobs.owner_user_id, userId)
          )
        )
        .returning();

      return NextResponse.json(
        {
          error: dispatchRes.error,
          job: serializeGenerationJob(failedRow ?? prepared),
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        job: serializeGenerationJob(prepared),
        resumedFromRaw: hasSavedRaw,
      },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to retry job.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
