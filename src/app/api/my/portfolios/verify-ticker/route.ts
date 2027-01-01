import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireUserApiAuth } from '@/lib/auth/user';
import { SUPPORTED_MARKETS } from '@/lib/markets/registry';
import { verifySingleTicker } from '@/lib/portfolios/validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const verifyTickerSchema = z.object({
  symbol: z.string().trim().min(1).max(30),
  benchmark_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  market: z.enum(SUPPORTED_MARKETS).default('IN'),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = verifyTickerSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation error in ticker request.',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await verifySingleTicker(getDb(), parsed.data);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Ticker verification failed.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
