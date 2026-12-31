import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import { refreshAllPortfoliosAndPrices } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      force_benchmark_rebackfill?: boolean;
    };
    const result = await refreshAllPortfoliosAndPrices(getDb(), {
      forceBenchmarkRebackfill: Boolean(body.force_benchmark_rebackfill),
    });
    revalidatePortfoliosCache();
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to refresh EOD prices';
    return NextResponse.json(
      { error: message },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
