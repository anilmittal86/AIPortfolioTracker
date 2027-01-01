import { NextResponse } from 'next/server';
import { getNeonAuth, isConsumerAuthConfigured } from '@/lib/auth/user';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ path: string[] }> };

function unconfiguredResponse(): NextResponse {
  return NextResponse.json(
    { error: 'Consumer authentication is not configured.' },
    { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function GET(
  request: Request,
  context: RouteContext
): Promise<Response> {
  if (!isConsumerAuthConfigured()) return unconfiguredResponse();
  return getNeonAuth().handler().GET(request, context);
}

export async function POST(
  request: Request,
  context: RouteContext
): Promise<Response> {
  if (!isConsumerAuthConfigured()) return unconfiguredResponse();
  return getNeonAuth().handler().POST(request, context);
}
