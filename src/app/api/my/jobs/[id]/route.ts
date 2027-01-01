import { and, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { generationJobs } from '@/db/schema';
import { requireUserApiAuth } from '@/lib/auth/user';
import { isActiveJobStatus } from '@/lib/jobs/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const idSchema = z.string().uuid();

export async function DELETE(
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
    const [existing] = await db
      .select({ id: generationJobs.id, status: generationJobs.status })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.id, id),
          eq(generationJobs.owner_user_id, auth.user.id)
        )
      )
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: 'Job not found' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (isActiveJobStatus(existing.status)) {
      return NextResponse.json(
        { error: 'Cancel the active job before deleting it.' },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    await db
      .delete(generationJobs)
      .where(
        and(
          eq(generationJobs.id, id),
          eq(generationJobs.owner_user_id, auth.user.id)
        )
      );

    return NextResponse.json(
      { deleted: true, id },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to delete job.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
