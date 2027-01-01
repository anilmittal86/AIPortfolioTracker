import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import {
  ADMIN_SESSION_COOKIE_NAME,
  verifyAdminSessionToken,
} from '@/lib/auth/admin';
import { getAuthenticatedUser } from '@/lib/auth/user';
import { getCachedPortfolioDetailWithFallback } from '@/lib/portfolios/cached';
import { buildPortfolioWorkbookBuffer } from '@/lib/portfolios/export-excel';
import { getPortfolioDetail } from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildSafeFilename(slug: string, asOfDate: string | null): string {
  const cleanSlug =
    slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'portfolio';
  const cleanDate = (asOfDate ?? 'eod').replace(/[^0-9-]+/g, '') || 'eod';
  return `${cleanSlug}-${cleanDate}.xlsx`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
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

    if (!detail && !isAdmin && user) {
      detail = await getPortfolioDetail(getDb(), slug, {
        includeHidden: false,
        viewerUserId: user.id,
      });
    }

    if (!detail) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }

    const bytes = await buildPortfolioWorkbookBuffer(detail);
    const filename = buildSafeFilename(
      detail.portfolio.slug,
      detail.metrics.as_of_date ?? detail.portfolio.t0_price_date
    );

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to export Excel workbook';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
