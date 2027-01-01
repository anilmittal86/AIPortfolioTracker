import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { moderateCommunityApproval } from '@/lib/admin/community-approvals';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const uuidSchema = z.string().uuid();

const patchSchema = z.object({
  action: z.enum(['approve', 'reject', 'revoke']),
  rejection_reason: z.string().trim().max(240).optional(),
  display_title: z.string().trim().min(1).max(160).optional(),
  universe_label: z.string().trim().max(60).nullable().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid prompt group ID' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid approval payload.',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const updated = await moderateCommunityApproval(getDb(), id, parsed.data);
    if (!updated) {
      return NextResponse.json(
        { error: 'Community prompt group not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    revalidatePortfoliosCache();
    return NextResponse.json(
      { approval: updated },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update community approval.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
