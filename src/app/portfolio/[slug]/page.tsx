import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PortfolioDetailClient } from '@/components/portfolio-detail-client';
import { getDb } from '@/db';
import { isAdminRequestAuthenticated } from '@/lib/auth/admin';
import { getAuthenticatedUser } from '@/lib/auth/user';
import { getCachedPortfolioDetailWithFallback } from '@/lib/portfolios/cached';
import { getPortfolioDetail } from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function PortfolioDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!process.env.DATABASE_URL?.trim()) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-12">
        <Link
          href="/"
          className="text-xs text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
        >
          ← Back to comparison
        </Link>
        <p className="mt-6 text-sm text-zinc-500 dark:text-zinc-400">
          DATABASE_URL is not configured.
        </p>
      </main>
    );
  }

  const [isAdmin, user] = await Promise.all([
    isAdminRequestAuthenticated(),
    getAuthenticatedUser(),
  ]);
  let detail = isAdmin
    ? await getPortfolioDetail(getDb(), slug, {
        includeHidden: true,
        viewerUserId: user?.id ?? null,
      })
    : await getCachedPortfolioDetailWithFallback(slug);

  if (detail && !isAdmin && user && detail.portfolio.owner_user_id === user.id) {
    detail = { ...detail, is_owner: true };
  } else if (!detail && !isAdmin && user) {
    detail = await getPortfolioDetail(getDb(), slug, {
      includeHidden: false,
      viewerUserId: user.id,
    });
  }

  if (!detail) {
    notFound();
  }

  return <PortfolioDetailClient detail={detail} />;
}
