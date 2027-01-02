import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { portfolioHoldings, portfolios, tickerFundamentals } from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import { toYfTicker } from '@/lib/market-data/yahoo';
import {
  FUNDAMENTALS_TTL_MS,
  refreshStaleFundamentals,
} from '@/lib/market/fundamentals';
import {
  SUPPORTED_MARKETS,
  inferMarketFromYfTicker,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';
import { revalidatePortfoliosCache } from '@/lib/portfolios/cached';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const refreshBodySchema = z.object({
  force: z.boolean().optional(),
  maxBatch: z.coerce.number().int().min(1).max(500).optional(),
  market: z.enum(SUPPORTED_MARKETS).optional(),
  symbols: z.array(z.string().trim().min(1).max(30)).max(500).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
  }

  const parsed = refreshBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid refresh payload',
        details: parsed.error.flatten(),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const db = getDb();
    const targetMap = new Map<string, MarketCode>();

    if (parsed.data.symbols && parsed.data.symbols.length > 0) {
      for (const rawSym of parsed.data.symbols) {
        const market =
          parsed.data.market ?? inferMarketFromYfTicker(rawSym);
        const yfTicker = toYfTicker(rawSym, market);
        if (!yfTicker || yfTicker.startsWith('^')) continue;
        targetMap.set(yfTicker, market);
      }
    } else {
      const rows = await db
        .select({
          yf_ticker: portfolioHoldings.yf_ticker,
          market: portfolios.market,
        })
        .from(portfolioHoldings)
        .innerJoin(portfolios, eq(portfolioHoldings.portfolio_id, portfolios.id));

      for (const r of rows) {
        if (!r.yf_ticker || r.yf_ticker.startsWith('^')) continue;
        const market = normalizeMarketCode(r.market);
        if (parsed.data.market && market !== parsed.data.market) continue;
        if (!targetMap.has(r.yf_ticker)) {
          targetMap.set(r.yf_ticker, market);
        }
      }
    }

    const targets = Array.from(targetMap.entries()).map(
      ([yfTicker, market]) => ({ yfTicker, market })
    );
    const result = await refreshStaleFundamentals(db, targets, {
      force: Boolean(parsed.data.force),
      maxBatch: parsed.data.maxBatch ?? 100,
    });

    const cachedRows = await db
      .select({
        yf_ticker: tickerFundamentals.yf_ticker,
        fetched_at: tickerFundamentals.fetched_at,
      })
      .from(tickerFundamentals);
    const nowMs = Date.now();
    const freshSet = new Set(
      cachedRows
        .filter((r) => nowMs - r.fetched_at.getTime() < FUNDAMENTALS_TTL_MS)
        .map((r) => r.yf_ticker)
    );
    const remainingMissing = targets.filter(
      (t) => !freshSet.has(t.yfTicker)
    ).length;

    revalidatePortfoliosCache();
    return NextResponse.json(
      { ...result, totalTracked: targets.length, remainingMissing },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to refresh ticker fundamentals',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
