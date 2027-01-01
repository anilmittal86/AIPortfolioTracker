import { NextResponse, type NextRequest } from 'next/server';
import { createNeonAuth } from '@neondatabase/auth/next/server';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export interface AuthenticatedConsumerUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

export function isConsumerAuthConfigured(): boolean {
  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  const secret = process.env.NEON_AUTH_COOKIE_SECRET?.trim();
  return Boolean(baseUrl && secret && secret.length >= 32);
}

let singletonAuth: ReturnType<typeof createNeonAuth> | null = null;
let singletonSignature = '';

/**
 * Lazy singleton so `next build` and unit tests without Neon Auth env vars
 * never fail at module import time.
 */
export function getNeonAuth(): ReturnType<typeof createNeonAuth> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  const secret = process.env.NEON_AUTH_COOKIE_SECRET?.trim();
  if (!baseUrl || !secret) {
    throw new Error(
      'Consumer auth is not configured (missing NEON_AUTH_BASE_URL or NEON_AUTH_COOKIE_SECRET).'
    );
  }
  if (secret.length < 32) {
    throw new Error(
      'NEON_AUTH_COOKIE_SECRET must be at least 32 characters long.'
    );
  }

  const sig = `${baseUrl}|${secret}`;
  if (!singletonAuth || singletonSignature !== sig) {
    singletonAuth = createNeonAuth({
      baseUrl,
      cookies: { secret },
    });
    singletonSignature = sig;
  }
  return singletonAuth;
}

export function sanitizeRedirectPath(
  candidate: string | null | undefined,
  fallback = '/dashboard'
): string {
  if (!candidate) return fallback;
  const trimmed = candidate.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}

export async function getAuthenticatedUser(): Promise<AuthenticatedConsumerUser | null> {
  if (!isConsumerAuthConfigured()) {
    return null;
  }

  try {
    const res = await getNeonAuth().getSession();
    const user = (res as { data?: { user?: Record<string, unknown> } | null })
      ?.data?.user;
    if (!user || typeof user.id !== 'string' || typeof user.email !== 'string') {
      return null;
    }
    return {
      id: user.id,
      email: user.email,
      name: typeof user.name === 'string' && user.name.trim() ? user.name.trim() : null,
      image: typeof user.image === 'string' && user.image.trim() ? user.image.trim() : null,
    };
  } catch {
    return null;
  }
}

export async function requireUserApiAuth(
  _request?: NextRequest
): Promise<
  | { user: AuthenticatedConsumerUser; errorResponse?: never }
  | { user?: never; errorResponse: NextResponse }
> {
  void _request;
  if (!isConsumerAuthConfigured()) {
    return {
      errorResponse: NextResponse.json(
        { error: 'Consumer authentication is not configured.' },
        { status: 503, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: 'Authentication required' },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  return { user };
}
