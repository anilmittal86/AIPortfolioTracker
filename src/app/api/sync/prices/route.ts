import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  SUPPORTED_MARKETS,
  isSupportedMarket,
  type MarketCode,
} from '@/lib/markets/registry';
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
      market?: string;
    };
    let market: MarketCode | undefined;
    if (body.market !== undefined && body.market !== null && String(body.market).trim() !== '') {
      if (!isSupportedMarket(body.market)) {
        return NextResponse.json(
          {
            error: `Invalid market "${body.market}". Expected one of: ${SUPPORTED_MARKETS.join(', ')}.`,
          },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      market = String(body.market).trim().toUpperCase() as MarketCode;
    }
    const result = await refreshAllPortfoliosAndPrices(getDb(), {
      market,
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
