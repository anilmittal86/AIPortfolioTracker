import { revalidateTag, unstable_cache } from 'next/cache';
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

export const getCachedPortfoliosSummary = unstable_cache(
  async (): Promise<ListPortfoliosResult> => listPortfoliosSummary(getDb()),
  ['portfolios-summary-v4'],
  { tags: [PORTFOLIOS_CACHE_TAG], revalidate: 3600 }
);

export const getCachedAdminPortfolios = unstable_cache(
  async (): Promise<AdminPortfoliosResult> => listAdminPortfolios(getDb()),
  ['admin-portfolios-v4'],
  { tags: [PORTFOLIOS_CACHE_TAG], revalidate: 3600 }
);

export function getCachedPortfolioDetail(
  slug: string
): Promise<PortfolioDetailResponse | null> {
  return unstable_cache(
    async (): Promise<PortfolioDetailResponse | null> =>
      getPortfolioDetail(getDb(), slug, { includeHidden: false }),
    ['portfolio-detail-v4', slug],
    {
      tags: [PORTFOLIOS_CACHE_TAG, portfolioDetailCacheTag(slug)],
      revalidate: 3600,
    }
  )();
}

function isMissingIncrementalCacheError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /incrementalCache|unstable_cache/i.test(msg);
}

export async function getCachedPortfoliosSummaryWithFallback(): Promise<ListPortfoliosResult> {
  try {
    return await getCachedPortfoliosSummary();
  } catch (err) {
    if (isMissingIncrementalCacheError(err)) {
      return listPortfoliosSummary(getDb());
    }
    throw err;
  }
}

export async function getCachedPortfolioDetailWithFallback(
  slug: string
): Promise<PortfolioDetailResponse | null> {
  try {
    return await getCachedPortfolioDetail(slug);
  } catch (err) {
    if (isMissingIncrementalCacheError(err)) {
      return getPortfolioDetail(getDb(), slug);
    }
    throw err;
  }
}

export function revalidatePortfoliosCache(slug?: string): void {
  try {
    revalidateTag(PORTFOLIOS_CACHE_TAG);
    if (slug) {
      revalidateTag(portfolioDetailCacheTag(slug));
    }
  } catch {
    // Safe no-op outside Next.js App Router runtime (e.g. unit tests)
  }
}
