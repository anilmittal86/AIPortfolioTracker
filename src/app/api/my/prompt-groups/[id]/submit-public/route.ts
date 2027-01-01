import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireUserApiAuth } from '@/lib/auth/user';
import {
  submitUserPromptGroupForPublic,
  withdrawUserPromptGroupPublicSubmission,
} from '@/lib/portfolios/user-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const idSchema = z.string().uuid();

const submitSchema = z.object({
  author_display_name: z.string().trim().min(1).max(60).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid prompt group ID' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let rawBody: unknown = {};
  const text = await request.text().catch(() => '');
  if (text.trim()) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  const parsed = submitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid submission payload.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const defaultAuthor =
    auth.user.name?.trim() || auth.user.email.split('@')[0]?.trim() || 'Member';
  const authorDisplayName = parsed.data.author_display_name ?? defaultAuthor;

  try {
    const result = await submitUserPromptGroupForPublic(
      getDb(),
      id,
      auth.user.id,
      authorDisplayName
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { prompt_group: result.group },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to submit prompt group.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid prompt group ID' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await withdrawUserPromptGroupPublicSubmission(
      getDb(),
      id,
      auth.user.id
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to withdraw leaderboard submission.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
