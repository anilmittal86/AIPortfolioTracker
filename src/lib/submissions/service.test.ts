import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { promptSubmissions } from '@/db/schema';

const dbState = vi.hoisted(() => ({
  db: null as unknown,
}));

vi.mock('@/db', async () => {
  const actual = await vi.importActual<typeof import('@/db')>('@/db');
  return {
    ...actual,
    getDb: () => dbState.db,
  };
});

import { GET as adminSubmissionsGet } from '@/app/api/admin/submissions/route';
import {
  DELETE as adminSubmissionDelete,
  PATCH as adminSubmissionPatch,
} from '@/app/api/admin/submissions/[id]/route';
import { POST as submissionsPost } from '@/app/api/submissions/route';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  isProtectedAdminApiPath,
} from '@/lib/auth/admin';
import {
  SUBMISSION_PENDING_QUEUE_LIMIT,
  hashSubmissionIp,
} from '@/lib/submissions/service';

describe('Prompt Submissions API & Moderation Queue', () => {
  const originalEnv = { ...process.env };
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let adminCookie = '';

  beforeEach(async () => {
    process.env = { ...originalEnv };
    process.env.ADMIN_PASSWORD = 'test-admin-password';
    delete process.env.ADMIN_SESSION_SECRET;

    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    db = drizzle(client, { schema });
    dbState.db = db;

    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('rejects too-short (<20) and oversized (>1000) prompt submissions with 400', async () => {
    const shortRes = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt_text: 'Too short prompt' }),
      })
    );
    expect(shortRes.status).toBe(400);

    const longRes = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt_text: 'A'.repeat(1001) }),
      })
    );
    expect(longRes.status).toBe(400);

    const rows = await db.select().from(promptSubmissions);
    expect(rows).toHaveLength(0);
  });

  it('silently accepts honeypot submissions (201) without writing to the database', async () => {
    const res = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: 'Find 20 quality Nifty Midcap 150 stocks with low debt.',
          website: 'https://spam.example.com',
        }),
      })
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    const rows = await db.select().from(promptSubmissions);
    expect(rows).toHaveLength(0);
  });

  it('stores salted ip_hash (not raw IP), hides private fields publicly, and rate limits at 3/hour per IP (429)', async () => {
    const ip = '203.0.113.42';

    for (let i = 1; i <= 3; i++) {
      const res = await submissionsPost(
        new NextRequest('http://localhost:3000/api/submissions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `${ip}, 10.0.0.1`,
          },
          body: JSON.stringify({
            prompt_text: `Strategy #${i}: Select 20 Nifty 500 stocks with low debt and rising ROE.`,
            submitter_name: 'Aarav',
            submitter_contact: 'aarav@example.com',
          }),
        })
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.ok).toBe(true);
      expect(typeof body.id).toBe('string');
      expect(body).not.toHaveProperty('ip_hash');
      expect(body).not.toHaveProperty('submitter_contact');
    }

    const expectedHash = await hashSubmissionIp(ip);
    const stored = await db.select().from(promptSubmissions);
    expect(stored).toHaveLength(3);
    expect(stored[0].ip_hash).toBe(expectedHash);
    expect(stored[0].ip_hash).not.toContain(ip);

    // 4th submission within 60 minutes from the same IP is rejected with 429
    const blockedRes = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({
          prompt_text:
            'Strategy #4: Should be blocked by the per-IP hourly rate limit.',
        }),
      })
    );
    expect(blockedRes.status).toBe(429);

    // Different IP still succeeds
    const otherIpRes = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '198.51.100.7',
        },
        body: JSON.stringify({
          prompt_text:
            'Select 15 debt-free specialty chemical companies in NSE.',
        }),
      })
    );
    expect(otherIpRes.status).toBe(201);
  });

  it('rejects new submissions with 503 when total pending rows reach 100', async () => {
    const bulkRows = Array.from(
      { length: SUBMISSION_PENDING_QUEUE_LIMIT },
      (_, idx) => ({
        prompt_text: `Pending benchmark prompt entry #${idx + 1} with valid length.`,
        status: 'pending' as const,
        ip_hash: `hash-${idx}`,
      })
    );
    await db.insert(promptSubmissions).values(bulkRows);

    const overflowRes = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '192.0.2.99',
        },
        body: JSON.stringify({
          prompt_text:
            'Select 20 high cash flow consumer companies from Nifty 200.',
        }),
      })
    );
    expect(overflowRes.status).toBe(503);
  });

  it('enforces admin auth (401/503) on /api/admin/submissions routes and supports full moderation lifecycle', async () => {
    const fakeId = '11111111-1111-4111-8111-111111111111';

    expect(isProtectedAdminApiPath('/api/admin/submissions', 'GET')).toBe(true);
    expect(
      isProtectedAdminApiPath(`/api/admin/submissions/${fakeId}`, 'PATCH')
    ).toBe(true);
    expect(
      isProtectedAdminApiPath(`/api/admin/submissions/${fakeId}`, 'DELETE')
    ).toBe(true);
    expect(isProtectedAdminApiPath('/api/submissions', 'POST')).toBe(false);

    // Unauthenticated -> 401
    expect(
      (
        await adminSubmissionsGet(
          new NextRequest('http://localhost:3000/api/admin/submissions')
        )
      ).status
    ).toBe(401);
    expect(
      (
        await adminSubmissionPatch(
          new NextRequest(
            `http://localhost:3000/api/admin/submissions/${fakeId}`,
            { method: 'PATCH', body: '{"status":"used"}' }
          ),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await adminSubmissionDelete(
          new NextRequest(
            `http://localhost:3000/api/admin/submissions/${fakeId}`,
            { method: 'DELETE' }
          ),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);

    // Create 2 submissions
    const create1 = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
        },
        body: JSON.stringify({
          prompt_text:
            'Select 20 Nifty Smallcap 250 exporters with high EBIT margins.',
          submitter_name: 'Meera',
          submitter_contact: 'meera@example.com',
        }),
      })
    );
    const { id: id1 } = (await create1.json()) as { id: string };

    const create2 = await submissionsPost(
      new NextRequest('http://localhost:3000/api/submissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.11',
        },
        body: JSON.stringify({
          prompt_text:
            'Select 15 Nifty Next 50 companies with strong dividend growth.',
        }),
      })
    );
    const { id: id2 } = (await create2.json()) as { id: string };

    // Mark id1 used
    const patchRes = await adminSubmissionPatch(
      new NextRequest(`http://localhost:3000/api/admin/submissions/${id1}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          cookie: adminCookie,
        },
        body: JSON.stringify({ status: 'used' }),
      }),
      { params: Promise.resolve({ id: id1 }) }
    );
    expect(patchRes.status).toBe(200);
    const patchedBody = (await patchRes.json()) as {
      submission: { status: string; submitter_contact: string | null };
    };
    expect(patchedBody.submission.status).toBe('used');
    expect(patchedBody.submission.submitter_contact).toBe('meera@example.com');

    // GET pending only -> id2 only
    const pendingRes = await adminSubmissionsGet(
      new NextRequest(
        'http://localhost:3000/api/admin/submissions?status=pending',
        { headers: { cookie: adminCookie } }
      )
    );
    expect(pendingRes.status).toBe(200);
    const pendingBody = (await pendingRes.json()) as {
      submissions: Array<{ id: string; status: string }>;
      pending_count: number;
    };
    expect(pendingBody.pending_count).toBe(1);
    expect(pendingBody.submissions.map((s) => s.id)).toEqual([id2]);

    // GET all -> pending first (id2), then used (id1)
    const allRes = await adminSubmissionsGet(
      new NextRequest(
        'http://localhost:3000/api/admin/submissions?status=all',
        { headers: { cookie: adminCookie } }
      )
    );
    const allBody = (await allRes.json()) as {
      submissions: Array<{ id: string; status: string }>;
    };
    expect(allBody.submissions.map((s) => s.id)).toEqual([id2, id1]);

    // Invalid UUID -> 400
    const badIdRes = await adminSubmissionPatch(
      new NextRequest(
        'http://localhost:3000/api/admin/submissions/not-a-uuid',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: adminCookie,
          },
          body: JSON.stringify({ status: 'dismissed' }),
        }
      ),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(badIdRes.status).toBe(400);

    // Delete id2
    const delRes = await adminSubmissionDelete(
      new NextRequest(`http://localhost:3000/api/admin/submissions/${id2}`, {
        method: 'DELETE',
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ id: id2 }) }
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, id: id2 });

    // Deleting missing id -> 404
    const delMissing = await adminSubmissionDelete(
      new NextRequest(`http://localhost:3000/api/admin/submissions/${id2}`, {
        method: 'DELETE',
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ id: id2 }) }
    );
    expect(delMissing.status).toBe(404);
  });
});
