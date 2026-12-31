import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { serializeGenerationJob } from '@/lib/jobs/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const idSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid job ID' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const db = getDb();
    const now = new Date();

    const [cancelledQueued] = await db
      .update(generationJobs)
      .set({
        cancel_requested: true,
        status: 'cancelled',
        progress_stage: 'Cancelled',
        completed_at: now,
        error_code: 'CANCELLED',
        error_message: 'Generation cancelled by admin.',
      })
      .where(and(eq(generationJobs.id, id), eq(generationJobs.status, 'queued')))
      .returning();

    if (cancelledQueued) {
      return NextResponse.json(
        { job: serializeGenerationJob(cancelledQueued) },
        { headers: NO_STORE_HEADERS }
      );
    }

    const [requestedCancel] = await db
      .update(generationJobs)
      .set({
        cancel_requested: true,
        progress_stage: 'Cancelling...',
      })
      .where(
        and(
          eq(generationJobs.id, id),
          inArray(generationJobs.status, [
            'running_llm',
            'repairing_json',
            'validating_market',
          ])
        )
      )
      .returning();

    if (requestedCancel) {
      return NextResponse.json(
        { job: serializeGenerationJob(requestedCancel) },
        { headers: NO_STORE_HEADERS }
      );
    }

    const [existing] = await db
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: 'Job not found' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { job: serializeGenerationJob(existing) },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to cancel job',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
