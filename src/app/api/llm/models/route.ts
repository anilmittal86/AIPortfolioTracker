import { NextResponse, type NextRequest } from 'next/server';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { discoverAvailableModels } from '@/lib/llm/discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';
  const result = await discoverAvailableModels({ forceRefresh });
  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
