import { asc, sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db';
import {
  indexConstituents,
  portfolioHoldings,
  portfolios,
  promptGroups,
} from '@/db/schema';
import { requireAdminApiAuth } from '@/lib/auth/admin';
import {
  resolveUniverseIndexKey,
  validateHoldingsUniverse,
  type UniverseViolation,
} from '@/lib/market/index-constituents';
import { normalizeMarketCode } from '@/lib/markets/registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireAdminApiAuth(request);
  if (authError) return authError;

  try {
    const db = getDb();
    const [portfolioRows, holdingRows, groupRows, rosterStats] =
      await Promise.all([
        db
          .select({
            id: portfolios.id,
            slug: portfolios.slug,
            title: portfolios.title,
            model_id: portfolios.model_id,
            market: portfolios.market,
            t0_price_date: portfolios.t0_price_date,
            prompt_text: portfolios.prompt_text,
            prompt_group_id: portfolios.prompt_group_id,
          })
          .from(portfolios)
          .orderBy(asc(portfolios.created_at)),
        db
          .select({
            portfolio_id: portfolioHoldings.portfolio_id,
            symbol: portfolioHoldings.symbol,
            company_name: portfolioHoldings.company_name,
          })
          .from(portfolioHoldings),
        db
          .select({
            id: promptGroups.id,
            display_title: promptGroups.display_title,
            universe_label: promptGroups.universe_label,
          })
          .from(promptGroups),
        db
          .select({
            index_key: indexConstituents.index_key,
            count: sql<number>`count(*)`,
            updated_at: sql<Date>`max(${indexConstituents.updated_at})`,
          })
          .from(indexConstituents)
          .groupBy(indexConstituents.index_key),
      ]);

    const groupById = new Map(groupRows.map((g) => [g.id, g]));
    const holdingsByPortfolio = new Map<
      string,
      Array<{ symbol: string; company_name: string }>
    >();
    for (const h of holdingRows) {
      const list = holdingsByPortfolio.get(h.portfolio_id) ?? [];
      list.push({ symbol: h.symbol, company_name: h.company_name });
      holdingsByPortfolio.set(h.portfolio_id, list);
    }

    const findings: Array<{
      portfolioId: string;
      slug: string;
      title: string;
      modelId: string;
      market: string;
      t0PriceDate: string;
      groupTitle: string | null;
      indexKey: string | null;
      indexLabel: string | null;
      status: string;
      rosterCount: number;
      violations: UniverseViolation[];
    }> = [];

    for (const p of portfolioRows) {
      const market = normalizeMarketCode(p.market);
      const group = p.prompt_group_id
        ? (groupById.get(p.prompt_group_id) ?? null)
        : null;
      const indexKey = resolveUniverseIndexKey({
        universeLabel: group?.universe_label ?? null,
        prompt: p.prompt_text,
        market,
      });
      if (!indexKey) continue;

      const pHoldings = holdingsByPortfolio.get(p.id) ?? [];
      const check = await validateHoldingsUniverse(db, {
        indexKey,
        holdings: pHoldings,
      });
      if (check.status === 'failed' || check.status === 'roster_unavailable') {
        findings.push({
          portfolioId: p.id,
          slug: p.slug,
          title: p.title,
          modelId: p.model_id,
          market,
          t0PriceDate: String(p.t0_price_date).slice(0, 10),
          groupTitle: group?.display_title ?? null,
          indexKey: check.indexKey,
          indexLabel: check.indexLabel,
          status: check.status,
          rosterCount: check.rosterCount,
          violations: check.violations,
        });
      }
    }

    return NextResponse.json(
      {
        note: 'Historical locked portfolios may differ from current index constituents due to subsequent index rebalancing.',
        totalPortfoliosScanned: portfolioRows.length,
        portfoliosWithViolations: findings.filter((f) => f.status === 'failed')
          .length,
        rosters: rosterStats.map((r) => ({
          indexKey: r.index_key,
          count: Number(r.count ?? 0),
          updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        })),
        findings,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to audit portfolio universes',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
