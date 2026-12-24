import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { listAdminPromptSubmissions } from '@/lib/submissions/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const rawStatus = request.nextUrl.searchParams.get('status');
  const filter = rawStatus === 'pending' ? 'pending' : 'all';

  try {
    const result = await listAdminPromptSubmissions(getDb(), filter);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Failed to load prompt submissions.';
    return NextResponse.json(
      { error: message },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
