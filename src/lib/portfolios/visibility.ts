import type { PromptGroupVisibility, PublishStatus } from '@/db/schema';

export interface VisibilityGroupLike {
  visibility: PromptGroupVisibility | string;
  owner_user_id?: string | null;
  publish_status?: PublishStatus | string | null;
}

export interface VisibilityPortfolioLike {
  is_hidden?: boolean;
  isHidden?: boolean;
}

/**
 * True only when a prompt group is explicitly published (`visibility === 'public'`)
 * AND, for user-owned groups (`owner_user_id != null`), community review is `'approved'`.
 */
export function isPubliclyVisibleGroup(
  group: VisibilityGroupLike | null | undefined
): boolean {
  if (!group) return false;
  if (group.visibility !== 'public') return false;
  if (group.owner_user_id != null) {
    return group.publish_status === 'approved';
  }
  return true;
}

/**
 * True only when BOTH the parent prompt group satisfies `isPubliclyVisibleGroup`
 * AND the individual portfolio override `is_hidden` is `false`.
 */
export function isPubliclyVisiblePortfolio(
  portfolio: VisibilityPortfolioLike,
  group: VisibilityGroupLike | null | undefined
): boolean {
  const hidden = Boolean(portfolio.is_hidden ?? portfolio.isHidden);
  return isPubliclyVisibleGroup(group) && !hidden;
}
