import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import {
  PROMPT_GROUP_POLARITIES,
  PROMPT_GROUP_VISIBILITIES,
} from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';
import {
  PromptGroupConflictError,
  updatePromptGroupById,
} from '@/lib/prompt-groups/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const uuidSchema = z.string().uuid();

const patchGroupSchema = z
  .object({
    display_title: z.string().trim().min(1).max(160).optional(),
    universe_label: z.string().trim().max(60).nullable().optional(),
    target_stock_count: z.coerce.number().int().positive().max(500).nullable().optional(),
    polarity: z.enum(PROMPT_GROUP_POLARITIES).optional(),
    visibility: z.enum(PROMPT_GROUP_VISIBILITIES).optional(),
    canonical_prompt: z.string().trim().min(1).max(4000).optional(),
  })
  .refine(
    (data) =>
      data.display_title !== undefined ||
      data.universe_label !== undefined ||
      data.target_stock_count !== undefined ||
      data.polarity !== undefined ||
      data.visibility !== undefined ||
      data.canonical_prompt !== undefined,
    { message: 'Provide at least one field to update.' }
  );

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid prompt group ID' },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = patchGroupSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid prompt group payload',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const updated = await updatePromptGroupById(getDb(), id, parsed.data);
    if (!updated) {
      return NextResponse.json(
        { error: 'Prompt group not found' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    revalidatePortfoliosCache();
    return NextResponse.json(
      { prompt_group: updated },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if (err instanceof PromptGroupConflictError) {
      return NextResponse.json(
        { error: err.message },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to update prompt group',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
