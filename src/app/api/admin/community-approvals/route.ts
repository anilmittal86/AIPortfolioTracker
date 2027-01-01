import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { listCommunityApprovals } from '@/lib/admin/community-approvals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const statusParam = request.nextUrl.searchParams.get('status');
  const statusFilter =
    statusParam === 'all' ? 'all' : 'pending_review';

  try {
    const data = await listCommunityApprovals(getDb(), statusFilter);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load community approvals.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
