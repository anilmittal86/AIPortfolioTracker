import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PortfolioDetailClient } from '@/components/portfolio-detail-client';
import { getDb } from '@/db';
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
          className="text-xs text-[#6B7280] hover:text-[#111111]"
        >
          ← Back to comparison
        </Link>
        <p className="mt-6 text-sm text-[#6B7280]">
          DATABASE_URL is not configured.
        </p>
      </main>
    );
  }

  const detail = await getPortfolioDetail(getDb(), slug);
  if (!detail) {
    notFound();
  }

  return <PortfolioDetailClient detail={detail} />;
}
