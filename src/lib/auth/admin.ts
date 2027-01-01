import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

export const ADMIN_SESSION_COOKIE_NAME = 'apb_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const ADMIN_SECRET_DOMAIN_PREFIX = 'apb-admin-v1:';

interface AdminSessionPayload {
  role: 'admin';
  iat: number;
  exp: number;
}

function getConfiguredAdminPassword(): string | null {
  const pwd = process.env.ADMIN_PASSWORD?.trim();
  return pwd && pwd.length > 0 ? pwd : null;
}

/** Returns true only when ADMIN_PASSWORD is non-empty in the environment. */
export function isAdminPasswordConfigured(): boolean {
  return getConfiguredAdminPassword() !== null;
}

function getAdminSigningMaterial(): string | null {
  // Fail closed whenever ADMIN_PASSWORD is absent, even if ADMIN_SESSION_SECRET is set.
  const adminPassword = getConfiguredAdminPassword();
  if (!adminPassword) return null;

  const sessionSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  const rawSecret =
    sessionSecret && sessionSecret.length > 0 ? sessionSecret : adminPassword;
  return `${ADMIN_SECRET_DOMAIN_PREFIX}${rawSecret}`;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const rem = input.length % 4;
  if (rem === 1) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + (rem === 0 ? '' : '='.repeat(4 - rem));
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secretMaterial: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secretMaterial),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function signPayloadSegment(
  payloadB64: string,
  secretMaterial: string
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await importHmacKey(secretMaterial);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(payloadB64)
  );
  return new Uint8Array(sigBuffer);
}

/** Verifies candidate input against ADMIN_PASSWORD using SHA-256 + constant-time compare. */
export async function verifyAdminPassword(input: string): Promise<boolean> {
  const configured = getConfiguredAdminPassword();
  if (!configured || typeof input !== 'string') return false;

  const enc = new TextEncoder();
  const [expectedDigest, candidateDigest] = await Promise.all([
    globalThis.crypto.subtle.digest('SHA-256', enc.encode(configured)),
    globalThis.crypto.subtle.digest('SHA-256', enc.encode(input)),
  ]);

  return timingSafeEqualBytes(
    new Uint8Array(expectedDigest),
    new Uint8Array(candidateDigest)
  );
}

/** Creates a stateless HMAC-SHA256 signed admin session token (7-day TTL). */
export async function createAdminSessionToken(): Promise<string> {
  const secretMaterial = getAdminSigningMaterial();
  if (!secretMaterial) {
    throw new Error('Admin password is not configured');
  }

  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ADMIN_SESSION_TTL_SECONDS;
  const payload: AdminSessionPayload = { role: 'admin', iat, exp };

  const enc = new TextEncoder();
  const payloadB64 = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const sigBytes = await signPayloadSegment(payloadB64, secretMaterial);
  const sigB64 = bytesToBase64Url(sigBytes);

  return `${payloadB64}.${sigB64}`;
}

/** Verifies an apb_admin_session token's HMAC signature, schema, and expiration. */
export async function verifyAdminSessionToken(
  token: string | undefined
): Promise<boolean> {
  const secretMaterial = getAdminSigningMaterial();
  if (!secretMaterial || !token) return false;

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;

  const [payloadB64, sigB64] = parts;
  const providedSig = base64UrlToBytes(sigB64);
  if (!providedSig || providedSig.length !== 32) return false;

  const expectedSig = await signPayloadSegment(payloadB64, secretMaterial);
  if (!timingSafeEqualBytes(providedSig, expectedSig)) return false;

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return false;
  }

  if (!parsed || typeof parsed !== 'object') return false;
  const record = parsed as Partial<AdminSessionPayload>;
  if (record.role !== 'admin') return false;
  if (
    typeof record.iat !== 'number' ||
    !Number.isFinite(record.iat) ||
    typeof record.exp !== 'number' ||
    !Number.isFinite(record.exp)
  ) {
    return false;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (record.exp <= nowSec) return false;
  if (record.iat > nowSec + 60) return false;

  return true;
}

/** Checks admin cookie from Next.js request headers (fail closed outside request scope). */
export async function isAdminRequestAuthenticated(): Promise<boolean> {
  if (!isAdminPasswordConfigured()) return false;

  let token: string | undefined;
  try {
    const cookieStore = await cookies();
    token = cookieStore.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  } catch {
    return false;
  }

  return verifyAdminSessionToken(token);
}

/** Returns 503 if unconfigured, 401 if unauthenticated, or null when authorized. */
export async function requireAdminApiAuth(
  request?: NextRequest
): Promise<NextResponse | null> {
  if (!isAdminPasswordConfigured()) {
    return NextResponse.json(
      { error: 'Admin password is not configured' },
      { status: 503 }
    );
  }

  const authenticated = request
    ? await verifyAdminSessionToken(
        request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value
      )
    : await isAdminRequestAuthenticated();

  if (!authenticated) {
    return NextResponse.json(
      { error: 'Admin authentication required' },
      { status: 401 }
    );
  }

  return null;
}

/** True for admin-only mutation/LLM API paths that require apb_admin_session. */
export function isProtectedAdminApiPath(
  pathname: string,
  method: string
): boolean {
  if (pathname.startsWith('/api/admin/submissions')) return true;
  if (pathname.startsWith('/api/admin/community-approvals')) return true;
  if (pathname.startsWith('/api/admin/jobs')) return true;
  if (pathname.startsWith('/api/admin/prompt-groups')) return true;
  if (pathname.startsWith('/api/admin/portfolios')) return true;
  if (pathname.startsWith('/api/admin/settings')) return true;
  if (pathname.startsWith('/api/admin/metadata')) return true;
  if (pathname.startsWith('/api/llm/')) return true;
  if (pathname.startsWith('/api/sync/')) return true;
  if (
    pathname === '/api/portfolios/preview' ||
    pathname === '/api/portfolios/lock' ||
    pathname === '/api/portfolios/verify-ticker' ||
    pathname === '/api/portfolios/replace-missing'
  ) {
    return true;
  }
  if (
    pathname.startsWith('/api/portfolios/') &&
    method !== 'GET' &&
    method !== 'HEAD' &&
    method !== 'OPTIONS'
  ) {
    return true;
  }
  return false;
}
