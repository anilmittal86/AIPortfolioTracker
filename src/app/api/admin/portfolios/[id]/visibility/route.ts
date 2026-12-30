import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import { updatePortfolioVisibility } from '@/lib/prompt-groups/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidSchema = z.string().uuid();

const bodySchema = z.object({
  is_hidden: z.boolean(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid portfolio ID' },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'is_hidden must be a boolean' },
      { status: 400 }
    );
  }

  try {
    const updated = await updatePortfolioVisibility(
      getDb(),
      id,
      parsed.data.is_hidden
    );
    if (!updated) {
      return NextResponse.json(
        { error: 'Portfolio not found' },
        { status: 404 }
      );
    }
    revalidatePortfoliosCache(updated.slug);
    return NextResponse.json(
      { portfolio: updated },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update portfolio visibility',
      },
      { status: 500 }
    );
  }
}
