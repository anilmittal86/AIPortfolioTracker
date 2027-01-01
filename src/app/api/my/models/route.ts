import { NextResponse, type NextRequest } from 'next/server';
import { requireUserApiAuth } from '@/lib/auth/user';
import { getConsumerOpenRouterModels } from '@/lib/llm/discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireUserApiAuth(request);
  if (auth.errorResponse) return auth.errorResponse;

  const models = getConsumerOpenRouterModels();
  return NextResponse.json(
    {
      models,
      provider: 'openrouter',
    },
    { headers: NO_STORE_HEADERS }
  );
}
