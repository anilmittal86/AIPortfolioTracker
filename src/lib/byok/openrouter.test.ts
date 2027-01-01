import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_DDL_STATEMENTS } from '@/db';
import * as schema from '@/db/schema';
import { userApiKeys } from '@/db/schema';
import {
  deleteUserOpenRouterKey,
  getDecryptedUserOpenRouterKey,
  getUserOpenRouterKeyMeta,
  saveUserOpenRouterKey,
  validateOpenRouterKey,
} from './openrouter';

const authMockState = vi.hoisted(() => ({
  configured: false,
  user: null as null | { id: string; email: string; name: string | null; image: string | null },
}));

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

vi.mock('@/lib/auth/user', () => ({
  isConsumerAuthConfigured: () => authMockState.configured,
  getAuthenticatedUser: async () => authMockState.user,
  requireUserApiAuth: async () => {
    if (!authMockState.configured) {
      const { NextResponse } = await import('next/server');
      return {
        errorResponse: NextResponse.json(
          { error: 'Consumer authentication is not configured.' },
          { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }
    if (!authMockState.user) {
      const { NextResponse } = await import('next/server');
      return {
        errorResponse: NextResponse.json(
          { error: 'Authentication required' },
          { status: 401, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }
    return { user: authMockState.user };
  },
}));

import {
  DELETE as deleteKeyRoute,
  GET as getKeyRoute,
  PUT as putKeyRoute,
} from '@/app/api/my/api-keys/openrouter/route';

describe('OpenRouter BYOK validation, encryption & API route guards', () => {
  const originalEnv = { ...process.env };
  const userId = '11111111-1111-4111-8111-111111111111';
  const sampleKey = 'sk-or-v1-1234567890abcdef1234567890abcdef';
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    for (const ddl of SCHEMA_DDL_STATEMENTS) {
      await client.exec(ddl);
    }
    pgliteState.db = drizzle(client, { schema });
  }, 30_000);

  beforeEach(async () => {
    await pgliteState.db.delete(userApiKeys);
    process.env = {
      ...originalEnv,
      BYOK_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    };
    authMockState.configured = false;
    authMockState.user = null;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    await client.close();
  });

  it('validates OpenRouter key via GET /api/v1/key and rejects malformed or unauthorized keys without leaking the key', async () => {
    const badFormat = await validateOpenRouterKey('not-an-openrouter-key');
    expect(badFormat.valid).toBe(false);

    const mockOkFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            label: 'Personal Key',
            limit_remaining: 42.5,
            is_free_tier: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as unknown as typeof fetch;

    const ok = await validateOpenRouterKey(sampleKey, mockOkFetch);
    expect(ok).toEqual({
      valid: true,
      label: 'Personal Key',
      limitRemaining: 42.5,
      isFreeTier: false,
    });

    const mock401Fetch = vi.fn(
      async () => new Response('Unauthorized', { status: 401 })
    ) as unknown as typeof fetch;
    const bad = await validateOpenRouterKey(sampleKey, mock401Fetch);
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.error).not.toContain(sampleKey);
    }
  });

  it('encrypts, returns masked metadata only, decrypts internally, and deletes per user', async () => {
    const saved = await saveUserOpenRouterKey(pgliteState.db, userId, sampleKey, {
      label: 'Main',
      limitRemaining: 25,
    });
    expect(saved.connected).toBe(true);
    expect(saved.key_last4).toBe('cdef');
    expect(JSON.stringify(saved)).not.toContain(sampleKey);
    expect(JSON.stringify(saved)).not.toContain('encrypted_key');

    const meta = await getUserOpenRouterKeyMeta(pgliteState.db, userId);
    expect(meta.connected).toBe(true);
    expect(meta.key_last4).toBe('cdef');

    const decrypted = await getDecryptedUserOpenRouterKey(pgliteState.db, userId);
    expect(decrypted).toBe(sampleKey);

    expect(await deleteUserOpenRouterKey(pgliteState.db, userId)).toBe(true);
    expect(await getDecryptedUserOpenRouterKey(pgliteState.db, userId)).toBeNull();
  });

  it('enforces 503 when unconfigured, 401 when unauthenticated, and never leaks plaintext or ciphertext via /api/my/api-keys/openrouter', async () => {
    const baseReq = () =>
      new NextRequest('http://localhost:3000/api/my/api-keys/openrouter');

    expect((await getKeyRoute(baseReq())).status).toBe(503);
    expect((await putKeyRoute(new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
      method: 'PUT',
      body: JSON.stringify({ api_key: sampleKey }),
    }))).status).toBe(503);
    expect((await deleteKeyRoute(new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
      method: 'DELETE',
    }))).status).toBe(503);

    authMockState.configured = true;
    authMockState.user = null;
    expect((await getKeyRoute(baseReq())).status).toBe(401);
    expect((await putKeyRoute(new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
      method: 'PUT',
      body: JSON.stringify({ api_key: sampleKey }),
    }))).status).toBe(401);
    expect((await deleteKeyRoute(new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
      method: 'DELETE',
    }))).status).toBe(401);

    authMockState.user = {
      id: userId,
      email: 'user@example.com',
      name: 'Test User',
      image: null,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: { label: 'My OR', limit_remaining: 10, is_free_tier: false },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    try {
      const putRes = await putKeyRoute(
        new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: sampleKey }),
        })
      );
      expect(putRes.status).toBe(200);
      expect(putRes.headers.get('cache-control')).toBe('private, no-store');
      const putText = await putRes.text();
      expect(putText).not.toContain(sampleKey);
      expect(putText).not.toContain('encrypted_key');
      expect(JSON.parse(putText)).toMatchObject({
        connected: true,
        key_last4: 'cdef',
        key_label: 'My OR',
      });

      const getRes = await getKeyRoute(baseReq());
      expect(getRes.status).toBe(200);
      const getText = await getRes.text();
      expect(getText).not.toContain(sampleKey);
      expect(getText).not.toContain('encrypted_key');

      const delRes = await deleteKeyRoute(
        new NextRequest('http://localhost:3000/api/my/api-keys/openrouter', {
          method: 'DELETE',
        })
      );
      expect(delRes.status).toBe(200);
      expect(await getUserOpenRouterKeyMeta(pgliteState.db, userId)).toMatchObject({
        connected: false,
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
