import { createHash } from 'node:crypto';
import type { PromptGroupPolarity } from '@/db/schema';
import type { MarketCode } from '@/lib/markets/registry';
import { detectRequestedStockCount } from '@/lib/llm/router';
import {
  cleanGroupDisplayTitle,
  inferPromptPolarity,
  inferUniverseLabel,
  normalizePromptForHash,
  slugifyGroupTitle,
} from '@/lib/prompt-groups/helpers';

export interface LegacyCohortRule {
  slug: string;
  display_title: string;
  universe_label: string | null;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  match: (normalizedPrompt: string, titleLower: string) => boolean;
}

/**
 * Deterministic rules normalizing known live benchmark cohorts into clean institutional prompt groups.
 * Original `portfolios.prompt_text` and `model_id` remain untouched in Postgres for auditability.
 */
export const LEGACY_COHORT_RULES: readonly LegacyCohortRule[] = [
  {
    slug: 'nifty-500-garp-25',
    display_title: 'Nifty 500 · GARP Quality',
    universe_label: 'Nifty 500',
    target_stock_count: 25,
    polarity: 'long',
    match: (p) =>
      p.includes('25 nifty 500 stocks offering growth at a reasonable price'),
  },
  {
    slug: 'nifty-smallcap-250-low-debt-growth-20',
    display_title: 'Nifty Smallcap 250 · Quality & Low-Debt Growth',
    universe_label: 'Nifty Smallcap 250',
    target_stock_count: 20,
    polarity: 'long',
    match: (p, t) =>
      p.includes('20 nifty smallcap 250') ||
      (t.includes('select 20 nifty smallcap 250') &&
        p.includes('low debt-to-equity')),
  },
  {
    slug: 'nifty-500-structural-growth-20',
    display_title: 'Nifty 500 · Structural Growth (3–5Y)',
    universe_label: 'Nifty 500',
    target_stock_count: 20,
    polarity: 'long',
    match: (p) =>
      p.includes('high-return portfolio of 20 indian stocks from the nifty 500'),
  },
  {
    slug: 'nifty-500-high-momentum-30',
    display_title: 'Nifty 500 · High-Momentum Leaders',
    universe_label: 'Nifty 500',
    target_stock_count: 30,
    polarity: 'long',
    match: (p) =>
      p.includes('30 stocks from the nifty 500 with strong momentum'),
  },
  {
    slug: 'nifty-smallcap-250-elimination-100',
    display_title: 'Nifty Smallcap 250 · Elimination Screen',
    universe_label: 'Nifty Smallcap 250',
    target_stock_count: 100,
    polarity: 'long',
    match: (p) =>
      p.includes('elimination methodology') &&
      (p.includes('smallcase 250') || p.includes('smallcap 250')),
  },
  {
    slug: 'nifty-500-forensic-red-flags-20',
    display_title: 'Nifty 500 · Forensic Red Flags',
    universe_label: 'Nifty 500',
    target_stock_count: 20,
    polarity: 'bearish_watchlist',
    match: (p, t) =>
      p.includes('books are mostly likely rigged') ||
      t.includes('forensic accounting red flags'),
  },
  {
    slug: 'nifty-500-5y-diversified-core-growth-50',
    display_title: 'Nifty 500 · Core Growth (5Y)',
    universe_label: 'Nifty 500',
    target_stock_count: 50,
    polarity: 'long',
    match: (p) =>
      p.includes('diversified portfolio of 50 stocks for 40 year old'),
  },
  {
    slug: 'multi-cap-high-growth-low-debt-30',
    display_title: 'Multi-Cap · High-Growth, Low-Debt',
    universe_label: 'Multi-Cap',
    target_stock_count: 30,
    polarity: 'long',
    match: (p) =>
      p.includes('combination of 30 stocks of large, mid and small cap'),
  },
  {
    slug: 'nifty-midcap-150-quality-growth-20',
    display_title: 'Nifty Midcap 150 · Quality Growth',
    universe_label: 'Nifty Midcap 150',
    target_stock_count: 20,
    polarity: 'long',
    match: (p) => p.includes('select 20 nifty midcap 150'),
  },
  {
    slug: 'nifty-100-large-cap-compounders-15',
    display_title: 'Nifty 100 · Large-Cap Compounders',
    universe_label: 'Nifty 100',
    target_stock_count: 15,
    polarity: 'long',
    match: (p) => p.includes('select 15 nifty 100 large-cap'),
  },
];

export interface PortfolioForBackfill {
  id: string;
  slug: string;
  title: string;
  prompt_text: string;
  prompt_group_id: string | null;
  model_id: string;
  t0_price_date: string;
  created_at: Date;
  stock_count: number;
}

export interface PlannedPromptGroup {
  slug: string;
  display_title: string;
  canonical_prompt: string;
  prompt_hash: string;
  universe_label: string | null;
  target_stock_count: number | null;
  polarity: PromptGroupPolarity;
  portfolios: PortfolioForBackfill[];
}

export function sha256PromptHash(
  promptText: string,
  market: MarketCode = 'IN'
): string {
  const normalized = normalizePromptForHash(promptText);
  const input = market === 'IN' ? normalized : `${market}:${normalized}`;
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function buildPromptGroupBackfillPlan(
  rows: readonly PortfolioForBackfill[]
): PlannedPromptGroup[] {
  const buckets = new Map<
    string,
    {
      rule: LegacyCohortRule | null;
      members: PortfolioForBackfill[];
    }
  >();

  for (const row of rows) {
    const normPrompt = normalizePromptForHash(row.prompt_text);
    const titleLower = row.title.trim().toLowerCase();
    const matchedRule =
      LEGACY_COHORT_RULES.find((r) => r.match(normPrompt, titleLower)) ?? null;
    const key = matchedRule
      ? `rule:${matchedRule.slug}`
      : `hash:${sha256PromptHash(row.prompt_text)}`;

    const existing = buckets.get(key);
    if (existing) {
      existing.members.push(row);
    } else {
      buckets.set(key, { rule: matchedRule, members: [row] });
    }
  }

  const usedSlugs = new Set<string>();
  const plan: PlannedPromptGroup[] = [];

  for (const bucket of buckets.values()) {
    const sortedMembers = [...bucket.members].sort((a, b) =>
      a.created_at.getTime() - b.created_at.getTime()
    );
    const earliest = sortedMembers[0];
    const canonicalPrompt = earliest.prompt_text.trim();
    const promptHash = sha256PromptHash(canonicalPrompt);

    const rule = bucket.rule;
    const displayTitle =
      rule?.display_title ??
      cleanGroupDisplayTitle(earliest.title, canonicalPrompt);
    const universeLabel =
      rule?.universe_label ??
      inferUniverseLabel(canonicalPrompt, earliest.title);
    const targetStockCount =
      rule?.target_stock_count ??
      detectRequestedStockCount(canonicalPrompt) ??
      (sortedMembers.length > 0
        ? Math.max(...sortedMembers.map((m) => m.stock_count))
        : null);
    const polarity =
      rule?.polarity ?? inferPromptPolarity(canonicalPrompt, earliest.title);

    let slug = rule?.slug ?? slugifyGroupTitle(displayTitle);
    if (usedSlugs.has(slug)) {
      let i = 2;
      while (usedSlugs.has(`${slug}-${i}`)) i++;
      slug = `${slug}-${i}`;
    }
    usedSlugs.add(slug);

    plan.push({
      slug,
      display_title: displayTitle,
      canonical_prompt: canonicalPrompt,
      prompt_hash: promptHash,
      universe_label: universeLabel,
      target_stock_count: targetStockCount,
      polarity,
      portfolios: sortedMembers,
    });
  }

  return plan.sort((a, b) => {
    const multiCmp =
      Number(b.portfolios.length > 1) - Number(a.portfolios.length > 1);
    if (multiCmp !== 0) return multiCmp;
    const aMax = a.portfolios
      .map((p) => p.t0_price_date.slice(0, 10))
      .sort()
      .at(-1) ?? '';
    const bMax = b.portfolios
      .map((p) => p.t0_price_date.slice(0, 10))
      .sort()
      .at(-1) ?? '';
    if (aMax !== bMax) return bMax.localeCompare(aMax);
    if (a.portfolios.length !== b.portfolios.length) {
      return b.portfolios.length - a.portfolios.length;
    }
    return a.display_title.localeCompare(b.display_title);
  });
}
