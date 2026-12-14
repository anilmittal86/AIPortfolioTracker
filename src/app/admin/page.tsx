import { AdminClient } from '@/components/admin-client';
import { getDb } from '@/db';
import { isPasswordGateEnabled } from '@/lib/auth';
import { discoverAvailableModels } from '@/lib/llm/discovery';
import {
  listPortfoliosSummary,
  type PortfolioSummaryItem,
} from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const passwordGateEnabled = isPasswordGateEnabled();

  const [summaryResult, availableModels] = await Promise.all([
    process.env.DATABASE_URL?.trim()
      ? listPortfoliosSummary(getDb()).catch(() => null)
      : Promise.resolve(null),
    discoverAvailableModels(),
  ]);

  const portfolios: PortfolioSummaryItem[] = summaryResult?.portfolios ?? [];
  const lastSyncAt: string | null = summaryResult?.last_sync_at ?? null;

  return (
    <AdminClient
      initialPortfolios={portfolios}
      initialLastSyncAt={lastSyncAt}
      initialAvailableModels={availableModels}
      passwordGateEnabled={passwordGateEnabled}
    />
  );
}
