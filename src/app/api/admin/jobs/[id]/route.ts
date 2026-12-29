import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { isActiveJobStatus } from '@/lib/jobs/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idSchema = z.string().uuid();

export async function DELETE(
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
      .select({ id: generationJobs.id, status: generationJobs.status })
      .from(generationJobs)
      .where(eq(generationJobs.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    }

    if (isActiveJobStatus(existing.status)) {
      return NextResponse.json(
        { error: 'Cancel the active job before deleting it.' },
        { status: 409 }
      );
    }

    await db.delete(generationJobs).where(eq(generationJobs.id, id));
    return NextResponse.json(
      { deleted: true, id },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to delete job',
      },
      { status: 500 }
    );
  }
}
