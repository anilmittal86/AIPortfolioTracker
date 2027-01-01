import { revalidatePath, revalidateTag } from 'next/cache';
import { getDb } from '@/db';
import {
  listAdminPortfolios,
  listPortfoliosSummary,
  getPortfolioDetail,
  type AdminPortfoliosResult,
  type ListPortfoliosResult,
  type PortfolioDetailResponse,
} from '@/lib/portfolios/service';

export const PORTFOLIOS_CACHE_TAG = 'portfolios';

export function portfolioDetailCacheTag(slug: string): string {
  return `portfolio:${slug}`;
}

export async function getCachedPortfoliosSummary(): Promise<ListPortfoliosResult> {
  return listPortfoliosSummary(getDb());
}

export async function getCachedAdminPortfolios(): Promise<AdminPortfoliosResult> {
  return listAdminPortfolios(getDb());
}

export async function getCachedPortfolioDetail(
  slug: string
): Promise<PortfolioDetailResponse | null> {
  return getPortfolioDetail(getDb(), slug, { includeHidden: false });
}

export async function getCachedPortfoliosSummaryWithFallback(): Promise<ListPortfoliosResult> {
  return listPortfoliosSummary(getDb());
}

export async function getCachedPortfolioDetailWithFallback(
  slug: string
): Promise<PortfolioDetailResponse | null> {
  return getPortfolioDetail(getDb(), slug, { includeHidden: false });
}

export function revalidatePortfoliosCache(slug?: string): void {
  try {
    revalidateTag(PORTFOLIOS_CACHE_TAG);
    revalidatePath('/');
    revalidatePath('/admin');
    revalidatePath('/api/portfolios');
    if (slug) {
      revalidateTag(portfolioDetailCacheTag(slug));
      revalidatePath(`/portfolio/${slug}`);
    }
  } catch {
    // Safe no-op outside Next.js App Router runtime (e.g. unit tests)
  }
}
