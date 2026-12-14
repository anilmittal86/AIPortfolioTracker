import { NextResponse, type NextRequest } from 'next/server';
import { discoverAvailableModels } from '@/lib/llm/discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';
  const result = await discoverAvailableModels({ forceRefresh });
  return NextResponse.json(result);
}
