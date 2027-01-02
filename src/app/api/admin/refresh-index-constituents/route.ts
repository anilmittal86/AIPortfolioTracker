import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  INDEX_KEYS,
  syncIndexConstituents,
} from '@/lib/market/index-constituents';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const refreshSchema = z.object({
  indexKeys: z.array(z.enum(INDEX_KEYS)).optional(),
  indexKey: z.enum(INDEX_KEYS).optional(),
  csvText: z.string().min(10).max(2_000_000).optional(),
  sourceUrl: z.string().trim().max(500).optional(),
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

  const parsed = refreshSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid request payload',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (parsed.data.csvText && !parsed.data.indexKey) {
    return NextResponse.json(
      { error: 'indexKey is required when providing csvText.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const db = getDb();
    const results =
      parsed.data.csvText && parsed.data.indexKey
        ? await syncIndexConstituents(db, [parsed.data.indexKey], {
            csvOverride: {
              indexKey: parsed.data.indexKey,
              csvText: parsed.data.csvText,
              sourceUrl: parsed.data.sourceUrl,
            },
          })
        : await syncIndexConstituents(db, parsed.data.indexKeys);

    return NextResponse.json({ results }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to refresh index constituents',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
