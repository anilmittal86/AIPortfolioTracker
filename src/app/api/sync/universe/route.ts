import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { importNseCsv } from '@/lib/market-data/yahoo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const contentType = request.headers.get('content-type') ?? '';
    let csvText = '';
    let targetIndex = 'NIFTY 500';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      const idxVal = formData.get('target_index');
      if (typeof idxVal === 'string' && idxVal.trim()) {
        targetIndex = idxVal.trim();
      }
      if (file instanceof File) {
        csvText = await file.text();
      } else if (typeof file === 'string') {
        csvText = file;
      }
    } else {
      const body = (await request.json()) as {
        csv_text?: string;
        target_index?: string;
      };
      csvText = body.csv_text ?? '';
      if (body.target_index?.trim()) {
        targetIndex = body.target_index.trim();
      }
    }

    if (!csvText.trim()) {
      return NextResponse.json(
        { error: 'CSV content is required.' },
        { status: 400 }
      );
    }

    const result = await importNseCsv(getDb(), csvText, targetIndex);
    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to import NSE CSV';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
