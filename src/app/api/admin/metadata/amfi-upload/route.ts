import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  applyAmfiUpload,
  getAdminMetadataSummary,
  parseAmfiUploadBuffer,
} from '@/lib/market-data/metadata';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'Attach an AMFI .xlsx or .csv file under field "file".' },
        { status: 400 }
      );
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File must be non-empty and under 15 MB.' },
        { status: 400 }
      );
    }

    const periodField = formData.get('amfi_period');
    const applyCutoffsField = formData.get('apply_cutoffs');
    const applyCutoffs =
      applyCutoffsField === 'true' || applyCutoffsField === '1';

    const buffer = new Uint8Array(await file.arrayBuffer());
    const parsed = await parseAmfiUploadBuffer(buffer, file.name);
    if (parsed.rows.length === 0) {
      return NextResponse.json(
        { error: 'No valid Large/Mid/Small Cap NSE rows found in file.' },
        { status: 400 }
      );
    }

    const amfiPeriod =
      typeof periodField === 'string' && periodField.trim()
        ? periodField.trim()
        : (parsed.detected_period ?? 'AMFI');

    const db = getDb();
    const applied = await applyAmfiUpload(db, parsed, {
      amfiPeriod,
      applyCutoffs,
    });
    revalidatePortfoliosCache();
    const summary = await getAdminMetadataSummary(db);

    return NextResponse.json({
      ...applied,
      amfi_period: amfiPeriod,
      suggested_large_cap_cutoff_cr: parsed.suggested_large_cap_cutoff_cr,
      suggested_mid_cap_cutoff_cr: parsed.suggested_mid_cap_cutoff_cr,
      summary,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to process AMFI upload file',
      },
      { status: 400 }
    );
  }
}
