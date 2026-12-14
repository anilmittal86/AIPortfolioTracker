import { DashboardClient } from '@/components/dashboard-client';
import { getDb } from '@/db';
import { isPasswordGateEnabled } from '@/lib/auth';
import {
  listPortfoliosSummary,
  type ListPortfoliosResult,
} from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const passwordGateEnabled = isPasswordGateEnabled();

  let initialData: ListPortfoliosResult = {
    portfolios: [],
    last_sync_at: null,
    available_models: [],
  };
  let initialDbWarning: string | null = null;

  if (!process.env.DATABASE_URL?.trim()) {
    initialDbWarning =
      'DATABASE_URL is not configured yet. Configure PostgreSQL in .env and run npm run db:push && npm run db:seed.';
  } else {
    try {
      initialData = await listPortfoliosSummary(getDb());
    } catch (err) {
      initialDbWarning =
        err instanceof Error
          ? `Database connection warning: ${err.message}`
          : 'Unable to query PostgreSQL database.';
    }
  }

  return (
    <DashboardClient
      initialData={initialData}
      passwordGateEnabled={passwordGateEnabled}
      initialDbWarning={initialDbWarning}
    />
  );
}
