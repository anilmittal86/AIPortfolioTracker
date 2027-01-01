import { afterEach, describe, expect, it } from 'vitest';
import {
  deriveSessionToken,
  isPasswordGateEnabled,
  isPublicMiddlewarePath,
  verifyCronBearerAuth,
  verifyPasswordInput,
  verifySessionCookie,
} from './auth';

describe('APP_PASSWORD & CRON_SECRET Auth', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('allows open access when APP_PASSWORD is unset', async () => {
    delete process.env.APP_PASSWORD;
    expect(isPasswordGateEnabled()).toBe(false);
    expect(await verifySessionCookie(undefined)).toBe(true);
  });

  it('signs and verifies session tokens when APP_PASSWORD is configured', async () => {
    process.env.APP_PASSWORD = 'correct-horse-battery';
    expect(isPasswordGateEnabled()).toBe(true);
    expect(await verifyPasswordInput('correct-horse-battery')).toBe(true);
    expect(await verifyPasswordInput('wrong-password')).toBe(false);

    const token = await deriveSessionToken('correct-horse-battery');
    expect(await verifySessionCookie(token)).toBe(true);
    expect(await verifySessionCookie('tampered-token')).toBe(false);
    expect(await verifySessionCookie(undefined)).toBe(false);
  });

  it('exempts login, gate, neon auth, static assets, and cron paths in middleware helper without bypassing /api/*.js', () => {
    expect(isPublicMiddlewarePath('/login')).toBe(true);
    expect(isPublicMiddlewarePath('/api/gate/login')).toBe(true);
    expect(isPublicMiddlewarePath('/api/gate/logout')).toBe(true);
    expect(isPublicMiddlewarePath('/api/auth/session')).toBe(true);
    expect(isPublicMiddlewarePath('/auth/sign-in')).toBe(true);
    expect(isPublicMiddlewarePath('/api/cron/update-nav')).toBe(true);
    expect(isPublicMiddlewarePath('/_next/static/chunk.js')).toBe(true);
    expect(isPublicMiddlewarePath('/logo.svg')).toBe(true);
    expect(isPublicMiddlewarePath('/')).toBe(false);
    expect(isPublicMiddlewarePath('/api/portfolios')).toBe(false);
    expect(isPublicMiddlewarePath('/api/foo.js')).toBe(false);
    expect(isPublicMiddlewarePath('/api/portfolios/test.css')).toBe(false);
  });

  it('validates CRON_SECRET bearer header strictly via SHA-256 constant-time digest compare', async () => {
    process.env.CRON_SECRET = 'cron-top-secret';
    expect(await verifyCronBearerAuth('Bearer cron-top-secret')).toBe(true);
    expect(await verifyCronBearerAuth('Bearer wrong-secret')).toBe(false);
    expect(await verifyCronBearerAuth('Bearer short')).toBe(false);
    expect(await verifyCronBearerAuth(null)).toBe(false);
  });
});
