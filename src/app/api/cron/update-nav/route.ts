import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { verifyCronBearerAuth } from '@/lib/auth';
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

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await verifyCronBearerAuth(request.headers.get('authorization')))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rawMarket = request.nextUrl.searchParams.get('market');
  let market: MarketCode | undefined;
  if (rawMarket !== null && rawMarket.trim().length > 0) {
    if (!isSupportedMarket(rawMarket)) {
      return NextResponse.json(
        {
          error: `Invalid market parameter "${rawMarket}". Expected one of: ${SUPPORTED_MARKETS.join(', ')}.`,
        },
        { status: 400 }
      );
    }
    market = rawMarket.trim().toUpperCase() as MarketCode;
  }

  try {
    const result = await refreshAllPortfoliosAndPrices(getDb(), { market });
    revalidatePortfoliosCache();
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Cron NAV update failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
