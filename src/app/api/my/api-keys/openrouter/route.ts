import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireUserApiAuth } from '@/lib/auth/user';
import {
  deleteUserOpenRouterKey,
  getUserOpenRouterKeyMeta,
  saveUserOpenRouterKey,
  validateOpenRouterKey,
} from '@/lib/byok/openrouter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const putKeySchema = z.object({
  api_key: z.string().trim().min(20).max(256),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const meta = await getUserOpenRouterKeyMeta(getDb(), auth.user.id);
    return NextResponse.json(meta, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load OpenRouter key status.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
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

  const parsed = putKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'OpenRouter API key must be between 20 and 256 characters.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const validation = await validateOpenRouterKey(parsed.data.api_key);
  if (!validation.valid) {
    return NextResponse.json(
      { error: validation.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const saved = await saveUserOpenRouterKey(
      getDb(),
      auth.user.id,
      parsed.data.api_key,
      {
        label: validation.label,
        limitRemaining: validation.limitRemaining,
      }
    );
    return NextResponse.json(saved, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to save OpenRouter API key.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const deleted = await deleteUserOpenRouterKey(getDb(), auth.user.id);
    return NextResponse.json({ deleted }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete OpenRouter API key.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
