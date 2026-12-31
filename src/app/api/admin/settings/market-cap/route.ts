import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  getAdminMetadataSummary,
  upsertBenchmarkMarketCapSettings,
} from '@/lib/market-data/metadata';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const settingsSchema = z
  .object({
    large_cap_cutoff_cr: z.coerce.number().int().positive().max(10_000_000),
    mid_cap_cutoff_cr: z.coerce.number().int().positive().max(10_000_000),
    cutoffs_label: z.string().trim().min(1).max(80),
    us_large_cap_cutoff_bn: z.coerce
      .number()
      .positive()
      .max(10_000)
      .optional(),
    us_mid_cap_cutoff_bn: z.coerce
      .number()
      .positive()
      .max(10_000)
      .optional(),
    us_cutoffs_label: z.string().trim().min(1).max(80).optional(),
  })
  .refine((d) => d.large_cap_cutoff_cr > d.mid_cap_cutoff_cr, {
    message: 'Large Cap cutoff must exceed Mid Cap cutoff.',
    path: ['large_cap_cutoff_cr'],
  })
  .refine(
    (d) =>
      d.us_large_cap_cutoff_bn === undefined ||
      d.us_mid_cap_cutoff_bn === undefined ||
      d.us_large_cap_cutoff_bn > d.us_mid_cap_cutoff_bn,
    {
      message: 'US Large Cap cutoff must exceed US Mid Cap cutoff.',
      path: ['us_large_cap_cutoff_bn'],
    }
  );

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const summary = await getAdminMetadataSummary(getDb());
    return NextResponse.json(summary, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load market-cap settings',
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = settingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid market-cap cutoff values',
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const db = getDb();
    await upsertBenchmarkMarketCapSettings(db, parsed.data);
    revalidatePortfoliosCache();
    const summary = await getAdminMetadataSummary(db);
    return NextResponse.json(summary, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update market-cap settings',
      },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
