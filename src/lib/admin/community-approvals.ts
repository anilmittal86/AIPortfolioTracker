import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
  type PromptGroupVisibility,
  type PublishStatus,
} from '@/db/schema';
import {
  computeBenchmarkAlphaForWindows,
  computeHorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import { formatDisplayModelName } from '@/lib/llm/display';
import { addCalendarDays } from '@/lib/market-data/yahoo';
import {
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CommunityApprovalChildPortfolio {
  id: string;
  slug: string;
  title: string;
  model_id: string;
  display_model_name: string;
  model_provider: string;
  t0_price_date: string;
  stock_count: number;
  return_itd: number | null;
  alpha_itd: number | null;
  benchmark_name: string;
  generation_mode: 'api_web_search' | 'manual_import';
  is_hidden: boolean;
}

export interface CommunityApprovalItem {
  id: string;
  slug: string;
  display_title: string;
  canonical_prompt: string;
  universe_label: string | null;
  market: MarketCode;
  target_stock_count: number | null;
  author_display_name: string | null;
  publish_status: PublishStatus;
  visibility: PromptGroupVisibility;
  publish_requested_at: string | null;
  publish_reviewed_at: string | null;
  publish_rejection_reason: string | null;
  created_at: string;
  portfolios: CommunityApprovalChildPortfolio[];
}

export interface CommunityApprovalsListResult {
  approvals: CommunityApprovalItem[];
  pending_count: number;
}

export async function countPendingCommunityApprovals(
  db: AnyPgDb
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(promptGroups)
    .where(
      and(
        isNotNull(promptGroups.owner_user_id),
        eq(promptGroups.publish_status, 'pending_review')
      )
    );
  return Number(row?.count ?? 0);
}

export async function listCommunityApprovals(
  db: AnyPgDb,
  statusFilter: 'pending_review' | 'all' = 'pending_review'
): Promise<CommunityApprovalsListResult> {
  const [pendingCount, groupRows] = await Promise.all([
    countPendingCommunityApprovals(db),
    db
      .select()
      .from(promptGroups)
      .where(
        statusFilter === 'pending_review'
          ? and(
              isNotNull(promptGroups.owner_user_id),
              eq(promptGroups.publish_status, 'pending_review')
            )
          : isNotNull(promptGroups.owner_user_id)
      )
      .orderBy(
        sql`CASE WHEN ${promptGroups.publish_status} = 'pending_review' THEN 0 WHEN ${promptGroups.publish_status} = 'approved' THEN 1 WHEN ${promptGroups.publish_status} = 'rejected' THEN 2 ELSE 3 END`,
        desc(promptGroups.publish_requested_at),
        desc(promptGroups.updated_at)
      ),
  ]);

  if (groupRows.length === 0) {
    return { approvals: [], pending_count: pendingCount };
  }

  const groupIds = groupRows.map((g) => g.id);
  const childRows = await db
    .select()
    .from(portfolios)
    .where(inArray(portfolios.prompt_group_id, groupIds))
    .orderBy(desc(portfolios.created_at));

  const childIds = childRows.map((p) => p.id);
  const benchmarkTickers = Array.from(
    new Set(
      childRows.map(
        (p) => p.benchmark_symbol || getMarketConfig(p.market).benchmarkSymbol
      )
    )
  );
  const minT0 =
    childRows.length > 0
      ? childRows.map((p) => String(p.t0_price_date).slice(0, 10)).sort()[0]
      : null;

  const [holdingCounts, navRows, benchRows] =
    childIds.length > 0
      ? await Promise.all([
          db
            .select({
              portfolio_id: portfolioHoldings.portfolio_id,
              count: sql<number>`count(*)`,
            })
            .from(portfolioHoldings)
            .where(inArray(portfolioHoldings.portfolio_id, childIds))
            .groupBy(portfolioHoldings.portfolio_id),
          db
            .select()
            .from(portfolioNavHistory)
            .where(inArray(portfolioNavHistory.portfolio_id, childIds))
            .orderBy(asc(portfolioNavHistory.trade_date)),
          benchmarkTickers.length > 0 && minT0
            ? db
                .select()
                .from(dailyPrices)
                .where(
                  and(
                    inArray(dailyPrices.yf_ticker, benchmarkTickers),
                    gte(dailyPrices.trade_date, addCalendarDays(minT0, -14))
                  )
                )
                .orderBy(asc(dailyPrices.trade_date))
            : Promise.resolve([]),
        ])
      : [[], [], []];

  const countMap = new Map<string, number>();
  for (const r of holdingCounts) {
    countMap.set(r.portfolio_id, Number(r.count));
  }

  const navByPortfolio = new Map<string, NavHistoryPoint[]>();
  for (const n of navRows) {
    const arr = navByPortfolio.get(n.portfolio_id) ?? [];
    arr.push({
      trade_date: String(n.trade_date).slice(0, 10),
      nav: Number(n.nav),
      benchmark_nav: Number(n.benchmark_nav),
    });
    navByPortfolio.set(n.portfolio_id, arr);
  }

  const benchMap = new Map<string, Map<string, number>>();
  for (const r of benchRows) {
    let inner = benchMap.get(r.yf_ticker);
    if (!inner) {
      inner = new Map<string, number>();
      benchMap.set(r.yf_ticker, inner);
    }
    inner.set(String(r.trade_date).slice(0, 10), Number(r.adj_close));
  }

  const childrenByGroup = new Map<string, CommunityApprovalChildPortfolio[]>();
  for (const p of childRows) {
    if (!p.prompt_group_id) continue;
    const market = normalizeMarketCode(p.market);
    const marketCfg = getMarketConfig(market);
    const benchmarkSym = p.benchmark_symbol || marketCfg.benchmarkSymbol;
    const t0Date = String(p.t0_price_date).slice(0, 10);
    const metrics = computeHorizonMetrics(
      navByPortfolio.get(p.id) ?? [],
      t0Date
    );
    const alpha = computeBenchmarkAlphaForWindows({
      t0Date,
      asOfDate: metrics.as_of_date,
      elapsedDays: metrics.elapsed_days,
      returns: {
        itd: metrics.return_itd,
        r3m: metrics.return_3m,
        r6m: metrics.return_6m,
        r1y: metrics.return_1y,
      },
      benchmarkPrices: benchMap.get(benchmarkSym) ?? new Map<string, number>(),
    });

    const arr = childrenByGroup.get(p.prompt_group_id) ?? [];
    arr.push({
      id: p.id,
      slug: p.slug,
      title: p.title,
      model_id: p.model_id,
      display_model_name: formatDisplayModelName(p.model_id),
      model_provider: p.model_provider,
      t0_price_date: t0Date,
      stock_count: countMap.get(p.id) ?? 0,
      return_itd: metrics.return_itd,
      alpha_itd: alpha.alphaSinceInceptionPct,
      benchmark_name: marketCfg.benchmarkName,
      generation_mode: p.generation_mode,
      is_hidden: p.is_hidden,
    });
    childrenByGroup.set(p.prompt_group_id, arr);
  }

  return {
    pending_count: pendingCount,
    approvals: groupRows.map((g) => ({
      id: g.id,
      slug: g.slug,
      display_title: g.display_title,
      canonical_prompt: g.canonical_prompt,
      universe_label: g.universe_label,
      market: normalizeMarketCode(g.market),
      target_stock_count: g.target_stock_count,
      author_display_name: g.author_display_name ?? null,
      publish_status: g.publish_status ?? 'private',
      visibility: g.visibility,
      publish_requested_at: g.publish_requested_at
        ? g.publish_requested_at.toISOString()
        : null,
      publish_reviewed_at: g.publish_reviewed_at
        ? g.publish_reviewed_at.toISOString()
        : null,
      publish_rejection_reason: g.publish_rejection_reason ?? null,
      created_at: g.created_at.toISOString(),
      portfolios: childrenByGroup.get(g.id) ?? [],
    })),
  };
}

export async function moderateCommunityApproval(
  db: AnyPgDb,
  groupId: string,
  input: {
    action: 'approve' | 'reject' | 'revoke';
    rejection_reason?: string;
    display_title?: string;
    universe_label?: string | null;
  }
): Promise<CommunityApprovalItem | null> {
  const [existing] = await db
    .select()
    .from(promptGroups)
    .where(
      and(eq(promptGroups.id, groupId), isNotNull(promptGroups.owner_user_id))
    )
    .limit(1);

  if (!existing) return null;

  const now = new Date();
  const patch: Partial<typeof promptGroups.$inferInsert> = {
    publish_reviewed_at: now,
    updated_at: now,
  };

  if (input.action === 'approve') {
    patch.publish_status = 'approved';
    patch.visibility = 'public';
    patch.publish_rejection_reason = null;
    if (input.display_title !== undefined) {
      patch.display_title = input.display_title.trim();
    }
    if (input.universe_label !== undefined) {
      patch.universe_label = input.universe_label?.trim() || null;
    }
  } else if (input.action === 'reject') {
    patch.publish_status = 'rejected';
    patch.visibility = 'hidden';
    patch.publish_rejection_reason = input.rejection_reason?.trim() || null;
  } else {
    patch.publish_status = 'private';
    patch.visibility = 'hidden';
  }

  await db.transaction(async (tx) => {
    await tx
      .update(promptGroups)
      .set(patch)
      .where(
        and(eq(promptGroups.id, groupId), isNotNull(promptGroups.owner_user_id))
      );

    if (input.action === 'approve') {
      await tx
        .update(portfolios)
        .set({ is_hidden: false })
        .where(eq(portfolios.prompt_group_id, groupId));
    }
  });

  const all = await listCommunityApprovals(db, 'all');
  return all.approvals.find((a) => a.id === groupId) ?? null;
}
