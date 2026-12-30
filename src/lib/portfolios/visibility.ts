import type { PromptGroupVisibility } from '@/db/schema';

export interface VisibilityGroupLike {
  visibility: PromptGroupVisibility | string;
}

export interface VisibilityPortfolioLike {
  is_hidden?: boolean;
  isHidden?: boolean;
}

/** True only when a prompt group is explicitly published (`visibility === 'public'`). */
export function isPubliclyVisibleGroup(
  group: VisibilityGroupLike | null | undefined
): boolean {
  if (!group) return false;
  return group.visibility === 'public';
}

/**
 * True only when BOTH the parent prompt group is `public` AND the individual
 * portfolio override `is_hidden` is `false`.
 */
export function isPubliclyVisiblePortfolio(
  portfolio: VisibilityPortfolioLike,
  group: VisibilityGroupLike | null | undefined
): boolean {
  const hidden = Boolean(portfolio.is_hidden ?? portfolio.isHidden);
  return isPubliclyVisibleGroup(group) && !hidden;
}
