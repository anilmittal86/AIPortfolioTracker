import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  dailyPrices,
  portfolioHoldings,
  portfolioNavHistory,
  portfolios,
  promptGroups,
  type PromptGroupPolarity,
  type PromptGroupVisibility,
  type PublishStatus,
} from '@/db/schema';
import {
  computeBenchmarkAlphaForWindows,
  computeHorizonMetrics,
  type HorizonMetrics,
  type NavHistoryPoint,
} from '@/lib/analytics/nav';
import { formatDisplayModelName } from '@/lib/llm/display';
import { addCalendarDays } from '@/lib/market-data/yahoo';
import {
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
  type MarketCurrency,
} from '@/lib/markets/registry';
import { isPubliclyVisibleGroup } from '@/lib/portfolios/visibility';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface UserPortfolioItem {
  id: string;
  slug: string;
  title: string;
  prompt_group_id: string | null;
  generation_job_id: string | null;
  market: MarketCode;
  currency: MarketCurrency;
  benchmark_symbol: string;
  benchmark_name: string;
  model_id: string;
  display_model_name: string;
  model_provider: string;
  web_search_enabled: boolean;
  generation_mode: 'api_web_search' | 'manual_import';
  billing_source: 'platform' | 'byok' | 'credits';
  t0_price_date: string;
  created_at: string;
  stocks_count: number;
  metrics: HorizonMetrics;
  sinceInceptionPct: number | null;
  return3mPct: number | null;
  return6mPct: number | null;
  return1yPct: number | null;
  alphaSinceInceptionPct: number | null;
  alpha3mPct: number | null;
  alpha6mPct: number | null;
  alpha1yPct: number | null;
}

export interface UserPromptGroupItem {
  id: string;
  slug: string;
  display_title: string;
  canonical_prompt: string;
  universe_label: string | null;
  market: MarketCode;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  visibility: PromptGroupVisibility;
  publish_status: PublishStatus;
  author_display_name: string | null;
  publish_requested_at: string | null;
  publish_reviewed_at: string | null;
  publish_rejection_reason: string | null;
  created_at: string;
  updated_at: string;
  portfolios: UserPortfolioItem[];
}

export interface UserPortfoliosDashboardResult {
  prompt_groups: UserPromptGroupItem[];
  portfolios: UserPortfolioItem[];
}

export async function listUserPortfoliosDashboard(
  db: AnyPgDb,
  userId: string
): Promise<UserPortfoliosDashboardResult> {
  const [groupRows, portfolioRows] = await Promise.all([
    db
      .select()
      .from(promptGroups)
      .where(eq(promptGroups.owner_user_id, userId))
      .orderBy(desc(promptGroups.updated_at), desc(promptGroups.created_at)),
    db
      .select()
      .from(portfolios)
      .where(eq(portfolios.owner_user_id, userId))
      .orderBy(desc(portfolios.created_at)),
  ]);

  if (portfolioRows.length === 0 && groupRows.length === 0) {
    return { prompt_groups: [], portfolios: [] };
  }

  const portfolioIds = portfolioRows.map((p) => p.id);
  const benchmarkTickers = Array.from(
    new Set(
      portfolioRows.map(
        (p) => p.benchmark_symbol || getMarketConfig(p.market).benchmarkSymbol
      )
    )
  );
  const minT0 =
    portfolioRows.length > 0
      ? portfolioRows
          .map((p) => String(p.t0_price_date).slice(0, 10))
          .sort()[0]
      : null;

  const [holdingCounts, navRows, benchRows] =
    portfolioIds.length > 0
      ? await Promise.all([
          db
            .select({
              portfolio_id: portfolioHoldings.portfolio_id,
              count: sql<number>`count(*)`,
            })
            .from(portfolioHoldings)
            .where(inArray(portfolioHoldings.portfolio_id, portfolioIds))
            .groupBy(portfolioHoldings.portfolio_id),
          db
            .select()
            .from(portfolioNavHistory)
            .where(inArray(portfolioNavHistory.portfolio_id, portfolioIds))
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
  for (const row of holdingCounts) {
    countMap.set(row.portfolio_id, Number(row.count));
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

  const benchPricesMap = new Map<string, Map<string, number>>();
  for (const r of benchRows) {
    let map = benchPricesMap.get(r.yf_ticker);
    if (!map) {
      map = new Map<string, number>();
      benchPricesMap.set(r.yf_ticker, map);
    }
    map.set(String(r.trade_date).slice(0, 10), Number(r.adj_close));
  }

  const portfolioItems: UserPortfolioItem[] = portfolioRows.map((p) => {
    const market = normalizeMarketCode(p.market);
    const marketCfg = getMarketConfig(market);
    const benchmarkSym = p.benchmark_symbol || marketCfg.benchmarkSymbol;
    const t0Date = String(p.t0_price_date).slice(0, 10);
    const navSeries = navByPortfolio.get(p.id) ?? [];
    const metrics = computeHorizonMetrics(navSeries, t0Date);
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
      benchmarkPrices:
        benchPricesMap.get(benchmarkSym) ?? new Map<string, number>(),
    });

    return {
      id: p.id,
      slug: p.slug,
      title: p.title,
      prompt_group_id: p.prompt_group_id ?? null,
      generation_job_id: p.generation_job_id ?? null,
      market,
      currency:
        (p.currency?.toUpperCase() === 'USD'
          ? 'USD'
          : marketCfg.currency) as MarketCurrency,
      benchmark_symbol: benchmarkSym,
      benchmark_name: marketCfg.benchmarkName,
      model_id: p.model_id,
      display_model_name: formatDisplayModelName(p.model_id),
      model_provider: p.model_provider,
      web_search_enabled: p.web_search_enabled,
      generation_mode: p.generation_mode,
      billing_source: p.billing_source ?? 'byok',
      t0_price_date: t0Date,
      created_at: p.created_at.toISOString(),
      stocks_count: countMap.get(p.id) ?? 0,
      metrics,
      sinceInceptionPct: metrics.return_itd,
      return3mPct: metrics.return_3m,
      return6mPct: metrics.return_6m,
      return1yPct: metrics.return_1y,
      alphaSinceInceptionPct: alpha.alphaSinceInceptionPct,
      alpha3mPct: alpha.alpha3mPct,
      alpha6mPct: alpha.alpha6mPct,
      alpha1yPct: alpha.alpha1yPct,
    };
  });

  const portfoliosByGroup = new Map<string, UserPortfolioItem[]>();
  for (const item of portfolioItems) {
    if (!item.prompt_group_id) continue;
    const arr = portfoliosByGroup.get(item.prompt_group_id) ?? [];
    arr.push(item);
    portfoliosByGroup.set(item.prompt_group_id, arr);
  }

  const promptGroupItems: UserPromptGroupItem[] = groupRows.map((g) => ({
    id: g.id,
    slug: g.slug,
    display_title: g.display_title,
    canonical_prompt: g.canonical_prompt,
    universe_label: g.universe_label,
    market: normalizeMarketCode(g.market),
    target_stock_count: g.target_stock_count,
    polarity: g.polarity,
    visibility: g.visibility,
    publish_status: g.publish_status ?? 'private',
    author_display_name: g.author_display_name ?? null,
    publish_requested_at: g.publish_requested_at
      ? g.publish_requested_at.toISOString()
      : null,
    publish_reviewed_at: g.publish_reviewed_at
      ? g.publish_reviewed_at.toISOString()
      : null,
    publish_rejection_reason: g.publish_rejection_reason ?? null,
    created_at: g.created_at.toISOString(),
    updated_at: g.updated_at.toISOString(),
    portfolios: portfoliosByGroup.get(g.id) ?? [],
  }));

  return {
    prompt_groups: promptGroupItems,
    portfolios: portfolioItems,
  };
}

export async function renameUserPortfolioBySlug(
  db: AnyPgDb,
  slug: string,
  userId: string,
  title: string
): Promise<{
  portfolio: { id: string; slug: string; title: string };
  wasPubliclyApproved: boolean;
} | null> {
  const [existing] = await db
    .select({
      id: portfolios.id,
      slug: portfolios.slug,
      prompt_group_id: portfolios.prompt_group_id,
    })
    .from(portfolios)
    .where(and(eq(portfolios.slug, slug), eq(portfolios.owner_user_id, userId)))
    .limit(1);

  if (!existing) return null;

  let wasPubliclyApproved = false;
  if (existing.prompt_group_id) {
    const [g] = await db
      .select({
        visibility: promptGroups.visibility,
        owner_user_id: promptGroups.owner_user_id,
        publish_status: promptGroups.publish_status,
      })
      .from(promptGroups)
      .where(eq(promptGroups.id, existing.prompt_group_id))
      .limit(1);
    wasPubliclyApproved = isPubliclyVisibleGroup(g);
  }

  const [updated] = await db
    .update(portfolios)
    .set({ title: title.trim() })
    .where(and(eq(portfolios.id, existing.id), eq(portfolios.owner_user_id, userId)))
    .returning({
      id: portfolios.id,
      slug: portfolios.slug,
      title: portfolios.title,
    });

  if (!updated) return null;
  return { portfolio: updated, wasPubliclyApproved };
}

export async function deleteUserPortfolioBySlug(
  db: AnyPgDb,
  slug: string,
  userId: string
): Promise<{ deleted: true; wasPubliclyApproved: boolean } | null> {
  return db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(portfolios)
      .where(and(eq(portfolios.slug, slug), eq(portfolios.owner_user_id, userId)))
      .returning({
        id: portfolios.id,
        prompt_group_id: portfolios.prompt_group_id,
      });

    if (!deleted) return null;

    let wasPubliclyApproved = false;
    if (deleted.prompt_group_id) {
      const [groupRow] = await tx
        .select({
          id: promptGroups.id,
          visibility: promptGroups.visibility,
          owner_user_id: promptGroups.owner_user_id,
          publish_status: promptGroups.publish_status,
        })
        .from(promptGroups)
        .where(
          and(
            eq(promptGroups.id, deleted.prompt_group_id),
            eq(promptGroups.owner_user_id, userId)
          )
        )
        .limit(1);

      if (groupRow) {
        wasPubliclyApproved = isPubliclyVisibleGroup(groupRow);
        const [countRow] = await tx
          .select({ count: sql<number>`count(*)` })
          .from(portfolios)
          .where(eq(portfolios.prompt_group_id, groupRow.id));

        if (Number(countRow?.count ?? 0) === 0) {
          await tx
            .delete(promptGroups)
            .where(
              and(
                eq(promptGroups.id, groupRow.id),
                eq(promptGroups.owner_user_id, userId)
              )
            );
        }
      }
    }

    return { deleted: true, wasPubliclyApproved };
  });
}

export async function submitUserPromptGroupForPublic(
  db: AnyPgDb,
  groupId: string,
  userId: string,
  authorDisplayName: string
): Promise<
  | { ok: true; group: UserPromptGroupItem }
  | { ok: false; status: 400 | 404 | 409; error: string }
> {
  const [group] = await db
    .select()
    .from(promptGroups)
    .where(
      and(
        eq(promptGroups.id, groupId),
        eq(promptGroups.owner_user_id, userId)
      )
    )
    .limit(1);

  if (!group) {
    return { ok: false, status: 404, error: 'Prompt group not found.' };
  }

  if (group.publish_status === 'approved') {
    return {
      ok: false,
      status: 409,
      error: 'This prompt group is already live on the public leaderboard.',
    };
  }

  const [eligible] = await db
    .select({ count: sql<number>`count(*)` })
    .from(portfolios)
    .where(
      and(
        eq(portfolios.prompt_group_id, groupId),
        eq(portfolios.owner_user_id, userId),
        eq(portfolios.generation_mode, 'api_web_search')
      )
    );

  if (Number(eligible?.count ?? 0) < 1) {
    return {
      ok: false,
      status: 400,
      error:
        'Add at least one AI-generated portfolio before submitting to the public leaderboard.',
    };
  }

  const now = new Date();
  const [updated] = await db
    .update(promptGroups)
    .set({
      publish_status: 'pending_review',
      publish_requested_at: now,
      publish_rejection_reason: null,
      author_display_name: authorDisplayName.trim().slice(0, 60) || null,
      updated_at: now,
    })
    .where(
      and(
        eq(promptGroups.id, groupId),
        eq(promptGroups.owner_user_id, userId)
      )
    )
    .returning();

  if (!updated) {
    return { ok: false, status: 404, error: 'Prompt group not found.' };
  }

  const dashboard = await listUserPortfoliosDashboard(db, userId);
  const hydrated = dashboard.prompt_groups.find((g) => g.id === updated.id);

  return {
    ok: true,
    group: hydrated ?? {
      id: updated.id,
      slug: updated.slug,
      display_title: updated.display_title,
      canonical_prompt: updated.canonical_prompt,
      universe_label: updated.universe_label,
      market: normalizeMarketCode(updated.market),
      target_stock_count: updated.target_stock_count,
      polarity: updated.polarity,
      visibility: updated.visibility,
      publish_status: updated.publish_status,
      author_display_name: updated.author_display_name ?? null,
      publish_requested_at: updated.publish_requested_at
        ? updated.publish_requested_at.toISOString()
        : null,
      publish_reviewed_at: updated.publish_reviewed_at
        ? updated.publish_reviewed_at.toISOString()
        : null,
      publish_rejection_reason: updated.publish_rejection_reason ?? null,
      created_at: updated.created_at.toISOString(),
      updated_at: updated.updated_at.toISOString(),
      portfolios: [],
    },
  };
}

export async function withdrawUserPromptGroupPublicSubmission(
  db: AnyPgDb,
  groupId: string,
  userId: string
): Promise<
  | { ok: true; group_id: string; publish_status: PublishStatus }
  | { ok: false; status: 404 | 409; error: string }
> {
  const [group] = await db
    .select({ id: promptGroups.id, publish_status: promptGroups.publish_status })
    .from(promptGroups)
    .where(
      and(
        eq(promptGroups.id, groupId),
        eq(promptGroups.owner_user_id, userId)
      )
    )
    .limit(1);

  if (!group) {
    return { ok: false, status: 404, error: 'Prompt group not found.' };
  }

  if (group.publish_status !== 'pending_review') {
    return {
      ok: false,
      status: 409,
      error: 'Only pending leaderboard requests can be withdrawn.',
    };
  }

  const [updated] = await db
    .update(promptGroups)
    .set({
      publish_status: 'private',
      publish_requested_at: null,
      updated_at: new Date(),
    })
    .where(
      and(
        eq(promptGroups.id, groupId),
        eq(promptGroups.owner_user_id, userId),
        eq(promptGroups.publish_status, 'pending_review')
      )
    )
    .returning({
      id: promptGroups.id,
      publish_status: promptGroups.publish_status,
    });

  if (!updated) {
    return {
      ok: false,
      status: 409,
      error: 'Submission status changed concurrently; please refresh.',
    };
  }

  return {
    ok: true,
    group_id: updated.id,
    publish_status: updated.publish_status,
  };
}
