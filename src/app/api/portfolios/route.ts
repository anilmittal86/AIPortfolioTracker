import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { listPortfoliosSummary } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const sp = request.nextUrl.searchParams;
    const model = sp.get('model') ?? undefined;
    const benchmarkOverride = sp.get('benchmark') ?? undefined;
    const search = sp.get('search') ?? undefined;
    const sort = sp.get('sort') ?? 'itd';
    const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc';

    const data = await listPortfoliosSummary(getDb(), {
      model,
      benchmarkOverride,
      search,
      sort,
      dir,
    });
    return NextResponse.json(data);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to load portfolios';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
