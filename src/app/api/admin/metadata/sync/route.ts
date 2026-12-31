import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { syncTickerMetadata } from '@/lib/market-data/metadata';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const syncBodySchema = z.object({
  force: z.boolean().optional(),
  symbols: z.array(z.string().trim().min(1).max(30)).max(500).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  const parsed = syncBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid sync payload',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await syncTickerMetadata(getDb(), parsed.data.symbols, {
      force: Boolean(parsed.data.force),
    });
    revalidatePortfoliosCache();
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to refresh ticker metadata',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
