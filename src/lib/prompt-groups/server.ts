import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '@/db/schema';
import {
  portfolios,
  promptGroups,
  type PromptGroupPolarity,
  type PromptGroupVisibility,
  type PublishStatus,
} from '@/db/schema';
import {
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';
import { detectRequestedStockCount } from '@/lib/llm/router';
import {
  sha256PromptHash,
} from '@/lib/prompt-groups/backfill-rules';
import {
  cleanGroupDisplayTitle,
  inferPromptPolarity,
  inferUniverseLabel,
  normalizePromptForHash,
  slugifyGroupTitle,
} from '@/lib/prompt-groups/helpers';

type AnyPgDb = PgDatabase<PgQueryResultHKT, typeof schema>;
type DbExecutor = Pick<AnyPgDb, 'select' | 'insert' | 'update'>;

export interface AdminPromptGroupItem {
  id: string;
  slug: string;
  display_title: string;
  canonical_prompt: string;
  prompt_hash: string;
  owner_user_id: string | null;
  author_display_name: string | null;
  publish_status: PublishStatus;
  universe_label: string | null;
  market: MarketCode;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  visibility: PromptGroupVisibility;
  portfolio_count: number;
  created_at: string;
  updated_at: string;
}

export interface NewPromptGroupInput {
  display_title: string;
  universe_label?: string | null;
  target_stock_count?: number | null;
  polarity?: PromptGroupPolarity;
  initialVisibility?: PromptGroupVisibility;
  canonical_prompt?: string;
  market?: MarketCode;
}

export { sha256PromptHash, normalizePromptForHash };

async function generateUniqueGroupSlug(
  db: DbExecutor,
  displayTitle: string
): Promise<string> {
  const base = slugifyGroupTitle(displayTitle);
  const existing = await db
    .select({ slug: promptGroups.slug })
    .from(promptGroups)
    .where(eq(promptGroups.slug, base));
  if (existing.length === 0) return base;
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base}-${suffix}`;
}

/**
 * Resolves an existing prompt group by explicit ID or normalized `prompt_hash`,
 * or inserts a new `prompt_groups` row atomically inside the caller's DB executor/transaction.
 */
export async function resolveOrCreatePromptGroupForLock(
  executor: DbExecutor,
  params: {
    prompt_text: string;
    portfolio_title: string;
    holdings_count: number;
    market?: MarketCode;
    owner_user_id?: string | null;
    explicit_group_id?: string | null;
    new_group?: NewPromptGroupInput | null;
  }
): Promise<string> {
  const ownerUserId = params.owner_user_id ?? null;
  const ownerFilter = ownerUserId
    ? eq(promptGroups.owner_user_id, ownerUserId)
    : isNull(promptGroups.owner_user_id);
  const market = normalizeMarketCode(
    params.market ?? params.new_group?.market ?? 'IN'
  );
  if (params.explicit_group_id) {
    const [existing] = await executor
      .select({
        id: promptGroups.id,
        market: promptGroups.market,
        owner_user_id: promptGroups.owner_user_id,
      })
      .from(promptGroups)
      .where(and(eq(promptGroups.id, params.explicit_group_id), ownerFilter))
      .limit(1);
    if (!existing) {
      throw new Error(
        `Selected prompt group (${params.explicit_group_id}) was not found.`
      );
    }
    const existingMarket = normalizeMarketCode(existing.market);
    if (existingMarket !== market) {
      throw new Error(
        `Cannot lock a ${getMarketConfig(market).label} portfolio into a ${getMarketConfig(existingMarket).label} prompt group.`
      );
    }
    return existing.id;
  }

  const canonicalPrompt = (
    params.new_group?.canonical_prompt?.trim() || params.prompt_text.trim()
  );
  const promptHash = sha256PromptHash(canonicalPrompt, market);

  const [byHash] = await executor
    .select({ id: promptGroups.id, market: promptGroups.market })
    .from(promptGroups)
    .where(and(eq(promptGroups.prompt_hash, promptHash), ownerFilter))
    .limit(1);
  if (byHash && normalizeMarketCode(byHash.market) === market) {
    return byHash.id;
  }

  const displayTitle =
    params.new_group?.display_title.trim() ||
    cleanGroupDisplayTitle(params.portfolio_title, canonicalPrompt);
  const universeLabel =
    params.new_group?.universe_label !== undefined
      ? params.new_group.universe_label?.trim() || null
      : inferUniverseLabel(canonicalPrompt, displayTitle);
  const targetStockCount =
    params.new_group?.target_stock_count !== undefined
      ? params.new_group.target_stock_count
      : (detectRequestedStockCount(canonicalPrompt) ?? params.holdings_count);
  const polarity: PromptGroupPolarity =
    params.new_group?.polarity ??
    inferPromptPolarity(canonicalPrompt, displayTitle);
  // Default newly created groups to 'hidden' (and 'private' publish_status for user-owned cohorts).
  const visibility: PromptGroupVisibility = ownerUserId
    ? 'hidden'
    : (params.new_group?.initialVisibility ?? 'hidden');

  let slug = await generateUniqueGroupSlug(executor, displayTitle);
  for (let attempt = 0; attempt < 3; attempt++) {
    const [created] = await executor
      .insert(promptGroups)
      .values({
        slug,
        display_title: displayTitle,
        canonical_prompt: canonicalPrompt,
        prompt_hash: promptHash,
        owner_user_id: ownerUserId,
        publish_status: 'private',
        universe_label: universeLabel,
        market,
        target_stock_count: targetStockCount,
        polarity,
        visibility,
      })
      .onConflictDoNothing()
      .returning({ id: promptGroups.id });

    if (created) {
      return created.id;
    }

    const [racedByHash] = await executor
      .select({ id: promptGroups.id })
      .from(promptGroups)
      .where(and(eq(promptGroups.prompt_hash, promptHash), ownerFilter))
      .limit(1);
    if (racedByHash) {
      return racedByHash.id;
    }

    slug = `${slugifyGroupTitle(displayTitle)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  throw new Error('Failed to create or resolve prompt group.');
}

export async function listAdminPromptGroups(
  db: AnyPgDb
): Promise<AdminPromptGroupItem[]> {
  const [groupRows, counts] = await Promise.all([
    db
      .select()
      .from(promptGroups)
      .orderBy(desc(promptGroups.updated_at), asc(promptGroups.display_title)),
    db
      .select({
        prompt_group_id: portfolios.prompt_group_id,
        count: sql<number>`count(*)`,
      })
      .from(portfolios)
      .groupBy(portfolios.prompt_group_id),
  ]);

  const countMap = new Map<string, number>();
  for (const row of counts) {
    if (row.prompt_group_id) {
      countMap.set(row.prompt_group_id, Number(row.count));
    }
  }

  return groupRows.map((g) => ({
    id: g.id,
    slug: g.slug,
    display_title: g.display_title,
    canonical_prompt: g.canonical_prompt,
    prompt_hash: g.prompt_hash,
    owner_user_id: g.owner_user_id ?? null,
    author_display_name: g.author_display_name ?? null,
    publish_status: g.publish_status ?? 'private',
    universe_label: g.universe_label,
    market: normalizeMarketCode(g.market),
    target_stock_count: g.target_stock_count,
    polarity: g.polarity,
    visibility: g.visibility,
    portfolio_count: countMap.get(g.id) ?? 0,
    created_at: g.created_at.toISOString(),
    updated_at: g.updated_at.toISOString(),
  }));
}

export class PromptGroupConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptGroupConflictError';
  }
}

export async function updatePromptGroupById(
  db: AnyPgDb,
  id: string,
  patch: {
    display_title?: string;
    universe_label?: string | null;
    target_stock_count?: number | null;
    polarity?: PromptGroupPolarity;
    visibility?: PromptGroupVisibility;
    canonical_prompt?: string;
  }
): Promise<AdminPromptGroupItem | null> {
  const [existing] = await db
    .select()
    .from(promptGroups)
    .where(eq(promptGroups.id, id))
    .limit(1);
  if (!existing) return null;

  const updateValues: Partial<typeof promptGroups.$inferInsert> = {
    updated_at: new Date(),
  };

  if (patch.display_title !== undefined) {
    updateValues.display_title = patch.display_title.trim();
  }
  if (patch.universe_label !== undefined) {
    updateValues.universe_label = patch.universe_label?.trim() || null;
  }
  if (patch.target_stock_count !== undefined) {
    updateValues.target_stock_count = patch.target_stock_count;
  }
  if (patch.polarity !== undefined) {
    updateValues.polarity = patch.polarity;
  }
  if (patch.visibility !== undefined) {
    updateValues.visibility = patch.visibility;
  }
  if (patch.canonical_prompt !== undefined) {
    const trimmedPrompt = patch.canonical_prompt.trim();
    const existingMarket = normalizeMarketCode(existing.market);
    const nextHash = sha256PromptHash(trimmedPrompt, existingMarket);
    if (nextHash !== existing.prompt_hash) {
      const ownerFilter = existing.owner_user_id
        ? eq(promptGroups.owner_user_id, existing.owner_user_id)
        : isNull(promptGroups.owner_user_id);
      const [conflict] = await db
        .select({ id: promptGroups.id, display_title: promptGroups.display_title })
        .from(promptGroups)
        .where(and(eq(promptGroups.prompt_hash, nextHash), ownerFilter))
        .limit(1);
      if (conflict && conflict.id !== id) {
        throw new PromptGroupConflictError(
          `Another prompt group ("${conflict.display_title}") already uses this exact normalized prompt.`
        );
      }
      updateValues.prompt_hash = nextHash;
    }
    updateValues.canonical_prompt = trimmedPrompt;
  }

  const [updated] = await db
    .update(promptGroups)
    .set(updateValues)
    .where(eq(promptGroups.id, id))
    .returning();

  if (!updated) return null;

  const [countRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(portfolios)
    .where(eq(portfolios.prompt_group_id, id));

  return {
    id: updated.id,
    slug: updated.slug,
    display_title: updated.display_title,
    canonical_prompt: updated.canonical_prompt,
    prompt_hash: updated.prompt_hash,
    owner_user_id: updated.owner_user_id ?? null,
    author_display_name: updated.author_display_name ?? null,
    publish_status: updated.publish_status ?? 'private',
    universe_label: updated.universe_label,
    market: normalizeMarketCode(updated.market),
    target_stock_count: updated.target_stock_count,
    polarity: updated.polarity,
    visibility: updated.visibility,
    portfolio_count: Number(countRow?.count ?? 0),
    created_at: updated.created_at.toISOString(),
    updated_at: updated.updated_at.toISOString(),
  };
}

export async function reassignPortfolioPromptGroup(
  db: AnyPgDb,
  portfolioId: string,
  promptGroupId: string | null
): Promise<{
  id: string;
  slug: string;
  prompt_group_id: string | null;
} | null> {
  if (promptGroupId !== null) {
    const [targetGroup] = await db
      .select({ id: promptGroups.id })
      .from(promptGroups)
      .where(eq(promptGroups.id, promptGroupId))
      .limit(1);
    if (!targetGroup) {
      throw new Error('Target prompt group not found.');
    }
  }

  const [updated] = await db
    .update(portfolios)
    .set({ prompt_group_id: promptGroupId })
    .where(eq(portfolios.id, portfolioId))
    .returning({
      id: portfolios.id,
      slug: portfolios.slug,
      prompt_group_id: portfolios.prompt_group_id,
    });

  return updated ?? null;
}

export async function updatePortfolioVisibility(
  db: AnyPgDb,
  portfolioId: string,
  isHidden: boolean
): Promise<{
  id: string;
  slug: string;
  is_hidden: boolean;
} | null> {
  const [updated] = await db
    .update(portfolios)
    .set({ is_hidden: isHidden })
    .where(eq(portfolios.id, portfolioId))
    .returning({
      id: portfolios.id,
      slug: portfolios.slug,
      is_hidden: portfolios.is_hidden,
    });

  return updated ?? null;
}
