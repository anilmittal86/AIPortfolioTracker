import { AdminClient } from '@/components/admin-client';
import { AdminLoginGate } from '@/components/admin-login-gate';
import { getDb } from '@/db';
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
import {
  listAdminPromptSubmissions,
  type AdminPromptSubmissionItem,
} from '@/lib/submissions/service';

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
  const hasDb = Boolean(process.env.DATABASE_URL?.trim());

  const [summaryResult, submissionsResult] = hasDb
    ? await Promise.all([
        getCachedAdminPortfolios().catch(() => null),
        listAdminPromptSubmissions(getDb(), 'all').catch(() => null),
      ])
    : [null, null];

  const portfolios: AdminPortfolioListItem[] = summaryResult?.portfolios ?? [];
  const lastSyncAt: string | null = summaryResult?.last_sync_at ?? null;
  const initialSubmissions: AdminPromptSubmissionItem[] =
    submissionsResult?.submissions ?? [];
  const initialPendingSubmissionsCount = submissionsResult?.pending_count ?? 0;

  return (
    <AdminClient
      initialPortfolios={portfolios}
      initialLastSyncAt={lastSyncAt}
      configuredProviders={configuredProviders}
      initialAvailableModels={initialAvailableModels}
      passwordGateEnabled={passwordGateEnabled}
      initialSubmissions={initialSubmissions}
      initialPendingSubmissionsCount={initialPendingSubmissionsCount}
    />
  );
}
