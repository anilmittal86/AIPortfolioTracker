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
      <main className="mx-auto max-w-2xl px-6 py-12">
        <div className="rounded-md border border-[#E5E7EB] bg-[#F8F9FA] p-6">
          <h1 className="text-sm font-semibold text-[#111827]">
            Database Not Configured
          </h1>
          <p className="mt-1 text-xs text-[#6B7280]">
            Set DATABASE_URL in .env to view portfolio details.
          </p>
          <Link
            href="/"
            className="mt-4 inline-block text-xs font-medium text-[#111827] underline"
          >
            Back to Dashboard
          </Link>
        </div>
      </main>
    );
  }

  const detail = await getPortfolioDetail(getDb(), slug);
  if (!detail) {
    notFound();
  }

  return <PortfolioDetailClient initialDetail={detail} />;
}
