import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { generationJobs } from '@/db/schema';
import {
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  isProtectedAdminApiPath,
} from '@/lib/auth/admin';
import { listAdminGenerationJobs } from './service';

const pgliteState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

vi.mock('@/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db')>();
  return {
    ...actual,
    getDb: () => pgliteState.db,
  };
});

import {
  DELETE as clearFinishedJobs,
  GET as getJobs,
  POST as createJobs,
} from '@/app/api/admin/jobs/route';
import { DELETE as deleteJob } from '@/app/api/admin/jobs/[id]/route';
import { POST as cancelJob } from '@/app/api/admin/jobs/[id]/cancel/route';
import { POST as retryJob } from '@/app/api/admin/jobs/[id]/retry/route';

describe('Admin Async Generation Jobs API & Stale Heartbeat Handling', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let client: PGlite;
  let adminCookie = '';

  beforeAll(async () => {
    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    pgliteState.db = drizzle(client, { schema });
  }, 30_000);

  beforeEach(async () => {
    await pgliteState.db.delete(generationJobs);
    process.env = {
      ...originalEnv,
      ADMIN_PASSWORD: 'test-admin-password',
      NEON_GENERATE_JOB_URL: 'https://example-br-generatejob.compute.neon.tech',
      WORKER_SHARED_SECRET: 'super-secret-worker-token-123456',
    };
    delete process.env.ADMIN_SESSION_SECRET;
    adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken()}`;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ accepted: true }), { status: 202 })
    ) as unknown as typeof fetch;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    await client.close();
  });

  it('rejects unauthenticated requests (401) across /api/admin/jobs* and marks routes protected in middleware classification', async () => {
    expect(isProtectedAdminApiPath('/api/admin/jobs', 'GET')).toBe(true);
    expect(isProtectedAdminApiPath('/api/admin/jobs', 'POST')).toBe(true);
    expect(
      isProtectedAdminApiPath(
        '/api/admin/jobs/11111111-1111-4111-8111-111111111111/cancel',
        'POST'
      )
    ).toBe(true);
    expect(
      isProtectedAdminApiPath(
        '/api/admin/jobs/11111111-1111-4111-8111-111111111111/retry',
        'POST'
      )
    ).toBe(true);

    const fakeId = '11111111-1111-4111-8111-111111111111';
    expect(
      (
        await getJobs(
          new NextRequest('http://localhost:3000/api/admin/jobs', {
            method: 'GET',
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await createJobs(
          new NextRequest('http://localhost:3000/api/admin/jobs', {
            method: 'POST',
            body: '{}',
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await cancelJob(
          new NextRequest(
            `http://localhost:3000/api/admin/jobs/${fakeId}/cancel`,
            { method: 'POST' }
          ),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await retryJob(
          new NextRequest(
            `http://localhost:3000/api/admin/jobs/${fakeId}/retry`,
            { method: 'POST' }
          ),
          { params: Promise.resolve({ id: fakeId }) }
        )
      ).status
    ).toBe(401);
  });

  it('enqueues queued job, dispatches with X-Worker-Secret, deduplicates active prompt+model, cancels, and retries from saved raw output', async () => {
    const req1 = new NextRequest('http://localhost:3000/api/admin/jobs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        prompt_text: 'Select top 30 quality Nifty Midcap 150 stocks.',
        models: ['gemini-2.5-pro'],
        providers: { 'gemini-2.5-pro': 'google' },
        api_models: { 'gemini-2.5-pro': 'gemini-2.5-pro' },
        web_search_enabled: true,
      }),
    });

    const res1 = await createJobs(req1);
    expect(res1.status).toBe(202);
    const body1 = (await res1.json()) as {
      jobs: Array<{ id: string; status: string; api_model: string }>;
    };
    expect(body1.jobs).toHaveLength(1);
    expect(body1.jobs[0].status).toBe('queued');
    expect(body1.jobs[0].api_model).toBe('gemini-2.5-pro');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [, dispatchInit] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect((dispatchInit.headers as Record<string, string>)['X-Worker-Secret']).toBe(
      'super-secret-worker-token-123456'
    );

    // Duplicate double-click returns existing active job without dispatching again
    const resDup = await createJobs(
      new NextRequest('http://localhost:3000/api/admin/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: adminCookie,
        },
        body: JSON.stringify({
          prompt_text: 'Select top 30 quality Nifty Midcap 150 stocks.',
          models: ['gemini-2.5-pro'],
        }),
      })
    );
    expect(resDup.status).toBe(202);
    const bodyDup = (await resDup.json()) as { jobs: Array<{ id: string }> };
    expect(bodyDup.jobs[0].id).toBe(body1.jobs[0].id);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    // Cancel queued job marks it cancelled immediately
    const cancelRes = await cancelJob(
      new NextRequest(
        `http://localhost:3000/api/admin/jobs/${body1.jobs[0].id}/cancel`,
        { method: 'POST', headers: { cookie: adminCookie } }
      ),
      { params: Promise.resolve({ id: body1.jobs[0].id }) }
    );
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as {
      job: { status: string; cancel_requested: boolean };
    };
    expect(cancelBody.job.status).toBe('cancelled');
    expect(cancelBody.job.cancel_requested).toBe(true);

    // Persist fake raw_llm_output and retry -> reports resumedFromRaw: true
    await pgliteState.db
      .update(generationJobs)
      .set({ raw_llm_output: '{"title":"Saved","holdings":[]}' })
      .where(eq(generationJobs.id, body1.jobs[0].id));

    const retryRes = await retryJob(
      new NextRequest(
        `http://localhost:3000/api/admin/jobs/${body1.jobs[0].id}/retry`,
        { method: 'POST', headers: { cookie: adminCookie } }
      ),
      { params: Promise.resolve({ id: body1.jobs[0].id }) }
    );
    expect(retryRes.status).toBe(202);
    const retryBody = (await retryRes.json()) as { resumedFromRaw: boolean };
    expect(retryBody.resumedFromRaw).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('auto-marks stale running jobs and unclaimed queued jobs older than 90s as failed (never leaking secrets)', async () => {
    const staleAt = new Date(Date.now() - 120_000);
    await pgliteState.db.insert(generationJobs).values([
      {
        prompt_text: 'Stale worker heartbeat test prompt.',
        model_id: 'gemini-2.5-pro',
        provider: 'google',
        api_model: 'gemini-2.5-pro',
        status: 'running_llm',
        started_at: staleAt,
        heartbeat_at: staleAt,
      },
      {
        prompt_text: 'Unclaimed queued worker test prompt.',
        model_id: 'gemini-2.5-pro',
        provider: 'google',
        api_model: 'gemini-2.5-pro',
        status: 'queued',
        created_at: staleAt,
      },
    ]);

    const out = await listAdminGenerationJobs(pgliteState.db, 20);
    expect(out.jobs).toHaveLength(2);
    expect(out.jobs.every((j) => j.status === 'failed')).toBe(true);
    expect(out.jobs.map((j) => j.error_code).sort()).toEqual([
      'WORKER_INTERRUPTED',
      'WORKER_UNCLAIMED',
    ]);
    expect(out.active_count).toBe(0);
    expect(JSON.stringify(out)).not.toContain('super-secret-worker-token');
  });

  it('deletes individual finished jobs, refuses deleting active jobs (409), and clears only finished jobs via DELETE /api/admin/jobs', async () => {
    const [activeRow] = await pgliteState.db
      .insert(generationJobs)
      .values({
        prompt_text: 'Still running job.',
        model_id: 'gemini-4-neon',
        provider: 'google',
        api_model: 'gemini-4-neon',
        status: 'running_llm',
        heartbeat_at: new Date(),
      })
      .returning({ id: generationJobs.id });
    const [done1, done2] = await pgliteState.db
      .insert(generationJobs)
      .values([
        {
          prompt_text: 'Completed job 1.',
          model_id: 'gemini-4-neon',
          provider: 'google',
          api_model: 'gemini-4-neon',
          status: 'completed',
        },
        {
          prompt_text: 'Failed job 2.',
          model_id: 'anthropic/claude-opus-5.6',
          provider: 'openrouter',
          api_model: 'anthropic/claude-opus-5.6',
          status: 'failed',
        },
      ])
      .returning({ id: generationJobs.id });

    // Unauthenticated DELETE returns 401
    expect(
      (
        await clearFinishedJobs(
          new NextRequest('http://localhost:3000/api/admin/jobs', {
            method: 'DELETE',
          })
        )
      ).status
    ).toBe(401);

    // Deleting an active job returns 409
    expect(
      (
        await deleteJob(
          new NextRequest(
            `http://localhost:3000/api/admin/jobs/${activeRow.id}`,
            { method: 'DELETE', headers: { cookie: adminCookie } }
          ),
          { params: Promise.resolve({ id: activeRow.id }) }
        )
      ).status
    ).toBe(409);

    // Deleting one finished job succeeds
    const singleDel = await deleteJob(
      new NextRequest(`http://localhost:3000/api/admin/jobs/${done1.id}`, {
        method: 'DELETE',
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ id: done1.id }) }
    );
    expect(singleDel.status).toBe(200);

    // Clearing all finished removes done2 while keeping activeRow intact
    const clearRes = await clearFinishedJobs(
      new NextRequest('http://localhost:3000/api/admin/jobs', {
        method: 'DELETE',
        headers: { cookie: adminCookie },
      })
    );
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ deleted_count: 1 });

    const remaining = await pgliteState.db.select().from(generationJobs);
    expect(remaining.map((r) => r.id)).toEqual([activeRow.id]);
    expect(done2.id).not.toBe(activeRow.id);
  });

  it('forces Stage 1 re-run on MAX_TOKENS retries, rejects retrying queued jobs (409), and assigns per-model batch idempotency keys', async () => {
    const [queuedJob] = await pgliteState.db
      .insert(generationJobs)
      .values({
        prompt_text: 'Queued job should reject retry.',
        model_id: 'gemini-4-neon',
        provider: 'google',
        api_model: 'gemini-4-neon',
        status: 'queued',
      })
      .returning({ id: generationJobs.id });

    const queuedRetryRes = await retryJob(
      new NextRequest(
        `http://localhost:3000/api/admin/jobs/${queuedJob.id}/retry`,
        { method: 'POST', headers: { cookie: adminCookie } }
      ),
      { params: Promise.resolve({ id: queuedJob.id }) }
    );
    expect(queuedRetryRes.status).toBe(409);

    const [truncatedJob] = await pgliteState.db
      .insert(generationJobs)
      .values({
        prompt_text: 'Truncated MAX_TOKENS job.',
        model_id: 'gemini-4-neon',
        provider: 'google',
        api_model: 'gemini-4-neon',
        status: 'failed',
        error_code: 'MAX_TOKENS',
        finish_reason: 'MAX_TOKENS',
        raw_llm_output: '{"title":"Partial truncated',
      })
      .returning({ id: generationJobs.id });

    const maxTokensRetryRes = await retryJob(
      new NextRequest(
        `http://localhost:3000/api/admin/jobs/${truncatedJob.id}/retry`,
        { method: 'POST', headers: { cookie: adminCookie } }
      ),
      { params: Promise.resolve({ id: truncatedJob.id }) }
    );
    expect(maxTokensRetryRes.status).toBe(202);
    const maxTokensBody = (await maxTokensRetryRes.json()) as {
      resumedFromRaw: boolean;
    };
    expect(maxTokensBody.resumedFromRaw).toBe(false);

    // Multi-model batch idempotency derives distinct per-model keys
    const batchRes = await createJobs(
      new NextRequest('http://localhost:3000/api/admin/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: adminCookie,
        },
        body: JSON.stringify({
          prompt_text: 'Select 15 quality large-cap Indian stocks.',
          models: ['gemini-4-neon', 'openai/gpt-6.3-astra'],
          idempotency_key: 'batch-key-123',
        }),
      })
    );
    expect(batchRes.status).toBe(202);
    const batchRows = await pgliteState.db.select().from(generationJobs);
    const batchKeys = batchRows
      .map((r) => r.idempotency_key)
      .filter((k): k is string => Boolean(k))
      .sort();
    expect(batchKeys).toEqual([
      'batch-key-123:gemini-4-neon',
      'batch-key-123:openai/gpt-6.3-astra',
    ]);
  });
});
