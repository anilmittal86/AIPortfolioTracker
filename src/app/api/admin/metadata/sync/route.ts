import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { syncTickerMetadata } from '@/lib/market-data/metadata';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      force?: boolean;
      symbols?: string[];
    };
    const symbols = Array.isArray(body.symbols)
      ? body.symbols.filter((s): s is string => typeof s === 'string')
      : undefined;

    const result = await syncTickerMetadata(getDb(), symbols, {
      force: Boolean(body.force),
    });
    revalidatePortfoliosCache();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to refresh ticker metadata',
      },
      { status: 500 }
    );
  }
}
