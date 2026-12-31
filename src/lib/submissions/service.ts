import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import * as schema from '@/db/schema';
import {
  PROMPT_SUBMISSION_STATUSES,
  promptSubmissions,
  type PromptSubmissionStatus,
} from '@/db/schema';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export const SUBMISSION_RATE_LIMIT_MAX = 3;
export const SUBMISSION_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
export const SUBMISSION_PENDING_QUEUE_LIMIT = 100;

export const submissionIdSchema = z.string().uuid();

export const publicSubmissionSchema = z.object({
  prompt_text: z
    .string()
    .trim()
    .min(20, 'Please enter at least 20 characters describing your prompt.')
    .max(1000, 'Prompt must be 1,000 characters or fewer.'),
  submitter_name: z
    .string()
    .trim()
    .max(80, 'Name must be 80 characters or fewer.')
    .optional(),
  submitter_contact: z
    .string()
    .trim()
    .max(120, 'Contact must be 120 characters or fewer.')
    .optional(),
  website: z.string().optional(),
});

export const updateSubmissionStatusSchema = z.object({
  status: z.enum(PROMPT_SUBMISSION_STATUSES),
});

export interface AdminPromptSubmissionItem {
  id: string;
  prompt_text: string;
  submitter_name: string | null;
  submitter_contact: string | null;
  status: PromptSubmissionStatus;
  created_at: string;
}

export interface ListAdminSubmissionsResult {
  submissions: AdminPromptSubmissionItem[];
  pending_count: number;
}

export type CreateSubmissionOutcome =
  | { ok: true; id: string }
  | { ok: false; status: 429 | 503; error: string };

export function extractClientIp(headers: Headers): string {
  const vercelForwarded = headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

export async function hashSubmissionIp(ip: string): Promise<string> {
  const salt =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.ADMIN_PASSWORD?.trim() ||
    'apb-submissions-v1';
  const enc = new TextEncoder();
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    enc.encode(`${salt}:${ip}`)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createPromptSubmission(
  db: AnyPgDb,
  input: {
    prompt_text: string;
    submitter_name?: string;
    submitter_contact?: string;
  },
  clientIp: string
): Promise<CreateSubmissionOutcome> {
  const ipHash = await hashSubmissionIp(clientIp);
  const windowStart = new Date(Date.now() - SUBMISSION_RATE_LIMIT_WINDOW_MS);

  const [rateRows, pendingRows] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(promptSubmissions)
      .where(
        and(
          eq(promptSubmissions.ip_hash, ipHash),
          gte(promptSubmissions.created_at, windowStart)
        )
      ),
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(promptSubmissions)
      .where(eq(promptSubmissions.status, 'pending')),
  ]);

  const recentCount = Number(rateRows[0]?.count ?? 0);
  if (recentCount >= SUBMISSION_RATE_LIMIT_MAX) {
    return {
      ok: false,
      status: 429,
      error:
        'Submission limit reached (3 per hour). Please wait a while before submitting again.',
    };
  }

  const pendingCount = Number(pendingRows[0]?.count ?? 0);
  if (pendingCount >= SUBMISSION_PENDING_QUEUE_LIMIT) {
    return {
      ok: false,
      status: 503,
      error:
        'The prompt review queue is temporarily full. Please try again later.',
    };
  }

  const [inserted] = await db
    .insert(promptSubmissions)
    .values({
      prompt_text: input.prompt_text,
      submitter_name: input.submitter_name?.trim() || null,
      submitter_contact: input.submitter_contact?.trim() || null,
      status: 'pending',
      ip_hash: ipHash,
    })
    .returning({ id: promptSubmissions.id });

  return { ok: true, id: inserted.id };
}

export async function listAdminPromptSubmissions(
  db: AnyPgDb,
  filter: 'pending' | 'all' = 'all'
): Promise<ListAdminSubmissionsResult> {
  const whereExpr =
    filter === 'pending' ? eq(promptSubmissions.status, 'pending') : undefined;

  const [rows, pendingCountRows] = await Promise.all([
    db
      .select({
        id: promptSubmissions.id,
        prompt_text: promptSubmissions.prompt_text,
        submitter_name: promptSubmissions.submitter_name,
        submitter_contact: promptSubmissions.submitter_contact,
        status: promptSubmissions.status,
        created_at: promptSubmissions.created_at,
      })
      .from(promptSubmissions)
      .where(whereExpr)
      .orderBy(
        sql`CASE WHEN ${promptSubmissions.status} = 'pending' THEN 0 ELSE 1 END`,
        desc(promptSubmissions.created_at)
      ),
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(promptSubmissions)
      .where(eq(promptSubmissions.status, 'pending')),
  ]);

  return {
    submissions: rows.map((r) => ({
      id: r.id,
      prompt_text: r.prompt_text,
      submitter_name: r.submitter_name,
      submitter_contact: r.submitter_contact,
      status: r.status,
      created_at:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
    })),
    pending_count: Number(pendingCountRows[0]?.count ?? 0),
  };
}

export async function updatePromptSubmissionStatus(
  db: AnyPgDb,
  id: string,
  status: PromptSubmissionStatus
): Promise<AdminPromptSubmissionItem | null> {
  const [updated] = await db
    .update(promptSubmissions)
    .set({ status })
    .where(eq(promptSubmissions.id, id))
    .returning({
      id: promptSubmissions.id,
      prompt_text: promptSubmissions.prompt_text,
      submitter_name: promptSubmissions.submitter_name,
      submitter_contact: promptSubmissions.submitter_contact,
      status: promptSubmissions.status,
      created_at: promptSubmissions.created_at,
    });

  if (!updated) return null;
  return {
    id: updated.id,
    prompt_text: updated.prompt_text,
    submitter_name: updated.submitter_name,
    submitter_contact: updated.submitter_contact,
    status: updated.status,
    created_at:
      updated.created_at instanceof Date
        ? updated.created_at.toISOString()
        : String(updated.created_at),
  };
}

export async function deletePromptSubmission(
  db: AnyPgDb,
  id: string
): Promise<boolean> {
  const deleted = await db
    .delete(promptSubmissions)
    .where(eq(promptSubmissions.id, id))
    .returning({ id: promptSubmissions.id });
  return deleted.length > 0;
}
