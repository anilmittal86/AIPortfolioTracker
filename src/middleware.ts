import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  isPasswordGateEnabled,
  isPublicMiddlewarePath,
  verifySessionCookie,
} from '@/lib/auth';
import {
  isProtectedAdminApiPath,
  requireAdminApiAuth,
} from '@/lib/auth/admin';

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  if (isPasswordGateEnabled() && !isPublicMiddlewarePath(pathname)) {
    const cookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const valid = await verifySessionCookie(cookie);
    if (!valid) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'Authentication required' },
          { status: 401 }
        );
      }

      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  if (isProtectedAdminApiPath(pathname, request.method)) {
    const authError = await requireAdminApiAuth(request);
    if (authError) return authError;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.webmanifest).*)',
  ],
};
