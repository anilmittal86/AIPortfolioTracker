import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import {
  deletePortfolioBySlug,
  getPortfolioDetail,
} from '@/lib/portfolios/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  try {
    const { slug } = await context.params;
    const detail = await getPortfolioDetail(getDb(), slug);
    if (!detail) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }
    return NextResponse.json(detail);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to fetch portfolio detail';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> }
): Promise<NextResponse> {
  try {
    const { slug } = await context.params;
    const deleted = await deletePortfolioBySlug(getDb(), slug);
    if (!deleted) {
      return NextResponse.json(
        { error: `Portfolio "${slug}" not found` },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: true, slug });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to delete portfolio';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
