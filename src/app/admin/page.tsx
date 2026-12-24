import { AdminClient } from '@/components/admin-client';
import { AdminLoginGate } from '@/components/admin-login-gate';
import { isPasswordGateEnabled } from '@/lib/auth';
import {
  isAdminPasswordConfigured,
  isAdminRequestAuthenticated,
} from '@/lib/auth/admin';
import {
  getCachedAvailableModels,
  getConfiguredProviders,
} from '@/lib/llm/discovery';
import { getCachedAdminPortfolios } from '@/lib/portfolios/cached';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const adminConfigured = isAdminPasswordConfigured();
  const adminAuthenticated = await isAdminRequestAuthenticated();

  if (!adminAuthenticated) {
    return <AdminLoginGate configured={adminConfigured} />;
  }

  const passwordGateEnabled = isPasswordGateEnabled();
  const configuredProviders = getConfiguredProviders();
  const initialAvailableModels = getCachedAvailableModels();

  const summaryResult = process.env.DATABASE_URL?.trim()
    ? await getCachedAdminPortfolios().catch(() => null)
    : null;

  const portfolios: AdminPortfolioListItem[] = summaryResult?.portfolios ?? [];
  const lastSyncAt: string | null = summaryResult?.last_sync_at ?? null;

  return (
    <AdminClient
      initialPortfolios={portfolios}
      initialLastSyncAt={lastSyncAt}
      configuredProviders={configuredProviders}
      initialAvailableModels={initialAvailableModels}
      passwordGateEnabled={passwordGateEnabled}
    />
  );
}
