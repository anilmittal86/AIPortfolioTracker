import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { refreshAllPortfoliosAndPrices } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(): Promise<NextResponse> {
  try {
    const result = await refreshAllPortfoliosAndPrices(getDb());
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to refresh EOD prices';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
