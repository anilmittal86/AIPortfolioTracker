export const SESSION_COOKIE_NAME = 'ai_bench_session';
const SESSION_PAYLOAD = 'ai_bench_authenticated_v1';

export function getConfiguredAppPassword(): string | null {
  const pwd = process.env.APP_PASSWORD?.trim();
  return pwd && pwd.length > 0 ? pwd : null;
}

export function isPasswordGateEnabled(): boolean {
  return getConfiguredAppPassword() !== null;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function deriveSessionToken(password: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(SESSION_PAYLOAD));
  return toHex(sig);
}

export async function verifyPasswordInput(
  candidate: string
): Promise<boolean> {
  const configured = getConfiguredAppPassword();
  if (!configured) return true;
  const expectedToken = await deriveSessionToken(configured);
  const candidateToken = await deriveSessionToken(candidate);
  return timingSafeEqualString(expectedToken, candidateToken);
}

export async function verifySessionCookie(
  cookieValue: string | undefined | null
): Promise<boolean> {
  const configured = getConfiguredAppPassword();
  if (!configured) return true;
  if (!cookieValue) return false;
  const expectedToken = await deriveSessionToken(configured);
  return timingSafeEqualString(cookieValue, expectedToken);
}

export function isPublicMiddlewarePath(pathname: string): boolean {
  if (
    pathname === '/login' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/logout' ||
    pathname.startsWith('/api/cron/') ||
    pathname.startsWith('/_next/') ||
    pathname === '/favicon.ico' ||
    pathname === '/icon.svg' ||
    pathname === '/apple-icon.png' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/robots.txt'
  ) {
    return true;
  }
  // Static asset extensions
  if (/\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|woff2?)$/i.test(pathname)) {
    return true;
  }
  return false;
}

export function verifyCronBearerAuth(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice('Bearer '.length).trim();
  return timingSafeEqualString(token, secret);
}
