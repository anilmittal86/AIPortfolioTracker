import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireUserApiAuth } from '@/lib/auth/user';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import {
  deleteUserPortfolioBySlug,
  renameUserPortfolioBySlug,
} from '@/lib/portfolios/user-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const renameSchema = z.object({
  title: z.string().trim().min(1).max(140),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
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

  const parsed = renameSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Title must be between 1 and 140 characters.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { slug } = await context.params;
    const res = await renameUserPortfolioBySlug(
      getDb(),
      slug,
      auth.user.id,
      parsed.data.title
    );
    if (!res) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    if (res.wasPubliclyApproved) {
      revalidatePortfoliosCache(slug);
    }
    return NextResponse.json(
      { portfolio: res.portfolio },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to rename portfolio.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { slug } = await context.params;
    const res = await deleteUserPortfolioBySlug(getDb(), slug, auth.user.id);
    if (!res) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    if (res.wasPubliclyApproved) {
      revalidatePortfoliosCache(slug);
    }
    return NextResponse.json(
      { deleted: true, slug },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to delete portfolio.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
