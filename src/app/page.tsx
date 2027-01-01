import { DashboardClient } from '@/components/dashboard-client';
import { getAuthenticatedUser } from '@/lib/auth/user';
import { getCachedPortfoliosSummary } from '@/lib/portfolios/cached';
import type { ListPortfoliosResult } from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  let initialData: ListPortfoliosResult = {
    portfolios: [],
    prompt_groups: [],
    available_universes: [],
    available_model_options: [],
    nifty500_baseline: {
      return_1m: null,
      return_3m: null,
      return_6m: null,
      return_1y: null,
      as_of_date: null,
    },
    last_sync_at: null,
    latest_eod_date: null,
    available_models: [],
  };
  let initialDbWarning: string | null = null;
  const user = await getAuthenticatedUser();

  if (!process.env.DATABASE_URL?.trim()) {
    initialDbWarning =
      'DATABASE_URL is not configured. Set PostgreSQL connection details and run npm run db:push && npm run db:seed.';
  } else {
    try {
      initialData = await getCachedPortfoliosSummary();
    } catch (err) {
      initialDbWarning =
        err instanceof Error
          ? `Database connection error: ${err.message}`
          : 'Unable to query PostgreSQL database.';
    }
  }

  return (
    <DashboardClient
      initialData={initialData}
      initialDbWarning={initialDbWarning}
      isUserSignedIn={Boolean(user)}
    />
  );
}
