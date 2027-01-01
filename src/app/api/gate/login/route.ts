import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  deriveSessionToken,
  getConfiguredAppPassword,
  isSecureRequest,
  verifyPasswordInput,
} from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const loginSchema = z.object({
  password: z.string().min(1, 'Password is required'),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const configured = getConfiguredAppPassword();
  if (!configured) {
    return NextResponse.json(
      { ok: true, gateEnabled: false },
      { headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Password is required' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const valid = await verifyPasswordInput(parsed.data.password);
  if (!valid) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return NextResponse.json(
      { error: 'Invalid password' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const token = await deriveSessionToken(configured);
  const response = NextResponse.json(
    { ok: true, gateEnabled: true },
    { headers: NO_STORE_HEADERS }
  );
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
