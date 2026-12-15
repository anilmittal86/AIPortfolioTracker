import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { listPortfoliosSummary } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const t0 = performance.now();
  try {
    const sp = request.nextUrl.searchParams;
    const model = sp.get('model') ?? undefined;
    const search = sp.get('search') ?? undefined;
    const sort = sp.get('sort') ?? 'itd';
    const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc';

    const data = await listPortfoliosSummary(getDb(), {
      model,
      search,
      sort,
      dir,
    });
    const dur = (performance.now() - t0).toFixed(1);
    return NextResponse.json(data, {
      headers: { 'Server-Timing': `app;dur=${dur}` },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to load portfolios';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
