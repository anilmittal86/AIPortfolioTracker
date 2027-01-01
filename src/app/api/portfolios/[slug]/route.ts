import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import {
  ADMIN_SESSION_COOKIE_NAME,
  requireAdminApiAuth,
  verifyAdminSessionToken,
} from '@/lib/auth/admin';
import { getAuthenticatedUser } from '@/lib/auth/user';
import {
  getCachedPortfolioDetailWithFallback,
  revalidatePortfoliosCache,
} from '@/lib/portfolios/cached';
import {
  deletePortfolioBySlug,
  getPortfolioDetail,
  renamePortfolioBySlug,
} from '@/lib/portfolios/service';

const renameSchema = z.object({
  title: z.string().trim().min(1).max(140),
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  const t0 = performance.now();
  try {
    const { slug } = await context.params;
    const isAdmin = await verifyAdminSessionToken(
      request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value
    );
    const user = await getAuthenticatedUser();
    let detail = isAdmin
      ? await getPortfolioDetail(getDb(), slug, {
          includeHidden: true,
          viewerUserId: user?.id ?? null,
        })
      : await getCachedPortfolioDetailWithFallback(slug);

    let usedPrivateRead = isAdmin;
    if (detail && !isAdmin && user && detail.portfolio.owner_user_id === user.id) {
      detail = { ...detail, is_owner: true };
      usedPrivateRead = true;
    } else if (!detail && !isAdmin && user) {
      detail = await getPortfolioDetail(getDb(), slug, {
        includeHidden: false,
        viewerUserId: user.id,
      });
      usedPrivateRead = Boolean(detail);
    }

    if (!detail) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }
    const dur = (performance.now() - t0).toFixed(1);
    return NextResponse.json(detail, {
      headers: {
        'Server-Timing': `app;dur=${dur}`,
        ...(usedPrivateRead ? { 'Cache-Control': 'private, no-store' } : {}),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to fetch portfolio detail';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = renameSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Title must be between 1 and 140 characters.' },
      { status: 400 }
    );
  }

  try {
    const { slug } = await context.params;
    const updated = await renamePortfolioBySlug(
      getDb(),
      slug,
      parsed.data.title
    );
    if (!updated) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }
    revalidatePortfoliosCache(slug);
    return NextResponse.json({ portfolio: updated });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to rename portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const { slug } = await context.params;
    const deleted = await deletePortfolioBySlug(getDb(), slug);
    if (!deleted) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }
    revalidatePortfoliosCache(slug);
    return NextResponse.json({ deleted: true, slug });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to delete portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
