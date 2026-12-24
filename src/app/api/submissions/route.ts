import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import {
  createPromptSubmission,
  extractClientIp,
  publicSubmissionSchema,
} from '@/lib/submissions/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  // Silently accept honeypot-triggered bot requests without writing to the database.
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    'website' in rawBody &&
    typeof (rawBody as { website?: unknown }).website === 'string' &&
    (rawBody as { website: string }).website.trim().length > 0
  ) {
    return NextResponse.json(
      { ok: true },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const parsed = publicSubmissionSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue =
      parsed.error.issues[0]?.message ?? 'Invalid submission details.';
    return NextResponse.json(
      { error: firstIssue, details: parsed.error.flatten() },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  try {
    const clientIp = extractClientIp(request.headers);
    const outcome = await createPromptSubmission(
      getDb(),
      {
        prompt_text: parsed.data.prompt_text,
        submitter_name: parsed.data.submitter_name,
        submitter_contact: parsed.data.submitter_contact,
      },
      clientIp
    );

    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        {
          status: outcome.status,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    }

    return NextResponse.json(
      { ok: true, id: outcome.id },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('prompt_submission_insert_error', err);
    return NextResponse.json(
      { error: 'Unable to save prompt submission right now.' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
