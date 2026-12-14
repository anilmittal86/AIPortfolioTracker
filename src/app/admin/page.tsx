import { AdminClient } from '@/components/admin-client';
import { getDb } from '@/db';
import { isPasswordGateEnabled } from '@/lib/auth';
import {
  listPortfoliosSummary,
  type PortfolioSummaryItem,
} from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const passwordGateEnabled = isPasswordGateEnabled();
  let portfolios: PortfolioSummaryItem[] = [];
  let lastSyncAt: string | null = null;

  if (process.env.DATABASE_URL?.trim()) {
    try {
      const summary = await listPortfoliosSummary(getDb());
      portfolios = summary.portfolios;
      lastSyncAt = summary.last_sync_at;
    } catch {
      portfolios = [];
    }
  }

  return (
    <AdminClient
      initialPortfolios={portfolios}
      initialLastSyncAt={lastSyncAt}
      passwordGateEnabled={passwordGateEnabled}
    />
  );
}
