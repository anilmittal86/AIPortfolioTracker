import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { refreshAllPortfoliosAndPrices } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      force_benchmark_rebackfill?: boolean;
    };
    const result = await refreshAllPortfoliosAndPrices(getDb(), {
      forceBenchmarkRebackfill: Boolean(body.force_benchmark_rebackfill),
    });
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to refresh EOD prices';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
