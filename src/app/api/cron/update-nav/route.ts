import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { verifyCronBearerAuth } from '@/lib/auth';
import { refreshAllPortfoliosAndPrices } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!verifyCronBearerAuth(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await refreshAllPortfoliosAndPrices(getDb());
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Cron NAV update failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
