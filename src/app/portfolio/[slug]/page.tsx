import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PortfolioDetailClient } from '@/components/portfolio-detail-client';
import { getDb } from '@/db';
import { isAdminRequestAuthenticated } from '@/lib/auth/admin';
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

  const isAdmin = await isAdminRequestAuthenticated();
  const detail = isAdmin
    ? await getPortfolioDetail(getDb(), slug, { includeHidden: true })
    : await getCachedPortfolioDetailWithFallback(slug);
  if (!detail) {
    notFound();
  }

  return <PortfolioDetailClient detail={detail} />;
}
