import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireUserApiAuth } from '@/lib/auth/user';
import { listUserPortfoliosDashboard } from '@/lib/portfolios/user-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const data = await listUserPortfoliosDashboard(getDb(), auth.user.id);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load your portfolios.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
