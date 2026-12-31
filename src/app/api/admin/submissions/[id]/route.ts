import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  deletePromptSubmission,
  submissionIdSchema,
  updatePromptSubmissionStatus,
  updateSubmissionStatusSchema,
} from '@/lib/submissions/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!submissionIdSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid submission ID.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const parsed = updateSubmissionStatusSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Status must be pending, used, or dismissed.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  try {
    const updated = await updatePromptSubmissionStatus(
      getDb(),
      id,
      parsed.data.status
    );
    if (!updated) {
      return NextResponse.json(
        { error: 'Submission not found.' },
        { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      { submission: updated },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to update submission.';
    return NextResponse.json(
      { error: message },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  const { id } = await context.params;
  if (!submissionIdSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Invalid submission ID.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  try {
    const deleted = await deletePromptSubmission(getDb(), id);
    if (!deleted) {
      return NextResponse.json(
        { error: 'Submission not found.' },
        { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      { deleted: true, id },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to delete submission.';
    return NextResponse.json(
      { error: message },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
