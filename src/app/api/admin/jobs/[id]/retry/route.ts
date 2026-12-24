import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  dispatchJobToNeonWorker,
  serializeGenerationJob,
} from '@/lib/jobs/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid job ID' }, { status: 400 });
  }

  try {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    }

    if (
      existing.status === 'running_llm' ||
      existing.status === 'repairing_json' ||
      existing.status === 'validating_market' ||
      existing.status === 'completed'
    ) {
      return NextResponse.json(
        { error: `Job cannot be retried from status "${existing.status}".` },
        { status: 409 }
      );
    }

    const hasSavedRaw = Boolean(existing.raw_llm_output?.trim());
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
      .where(eq(generationJobs.id, id))
      .returning();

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
        .where(eq(generationJobs.id, id))
        .returning();

      return NextResponse.json(
        {
          error: dispatchRes.error,
          job: serializeGenerationJob(failedRow ?? prepared ?? existing),
        },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        job: serializeGenerationJob(prepared ?? existing),
        resumedFromRaw: hasSavedRaw,
      },
      { status: 202, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to retry job',
      },
      { status: 500 }
    );
  }
}
