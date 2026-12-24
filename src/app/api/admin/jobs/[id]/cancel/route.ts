import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  isActiveJobStatus,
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

    if (!isActiveJobStatus(existing.status)) {
      return NextResponse.json({ job: serializeGenerationJob(existing) });
    }

    const now = new Date();
    const isStillQueued = existing.status === 'queued';
    const [updated] = await db
      .update(generationJobs)
      .set(
        isStillQueued
          ? {
              cancel_requested: true,
              status: 'cancelled',
              progress_stage: 'Cancelled',
              completed_at: now,
              error_code: 'CANCELLED',
              error_message: 'Generation cancelled by admin.',
            }
          : {
              cancel_requested: true,
              progress_stage: 'Cancelling...',
            }
      )
      .where(eq(generationJobs.id, id))
      .returning();

    return NextResponse.json(
      { job: serializeGenerationJob(updated ?? existing) },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to cancel job',
      },
      { status: 500 }
    );
  }
}
