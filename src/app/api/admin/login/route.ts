import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionToken,
  isAdminPasswordConfigured,
  verifyAdminPassword,
} from '@/lib/auth/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const adminLoginSchema = z.object({
  password: z.string(),
});

function isSecureRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return request.nextUrl.protocol === 'https:';
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isAdminPasswordConfigured()) {
    return NextResponse.json(
      { error: 'Admin password is not configured' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const parsed = adminLoginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Password is required' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const valid = await verifyAdminPassword(parsed.data.password);
  if (!valid) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return NextResponse.json(
      { error: 'Invalid password' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const token = await createAdminSessionToken();
  const response = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
  response.cookies.set(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'lax',
    path: '/',
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
  return response;
}
