import { AdminClient } from '@/components/admin-client';
import { AdminLoginGate } from '@/components/admin-login-gate';
import { getDb } from '@/db';
import { isPasswordGateEnabled } from '@/lib/auth';
import {
  listCommunityApprovals,
  type CommunityApprovalItem,
} from '@/lib/admin/community-approvals';
import {
  isAdminPasswordConfigured,
  isAdminRequestAuthenticated,
} from '@/lib/auth/admin';
import {
  listAdminGenerationJobs,
  type GenerationJobItem,
} from '@/lib/jobs/service';
import {
  discoverAvailableModels,
  getCachedAvailableModels,
  getConfiguredProviders,
} from '@/lib/llm/discovery';
import {
  getAdminMetadataSummary,
  type AdminMetadataSummary,
} from '@/lib/market-data/metadata';
import { getCachedAdminPortfolios } from '@/lib/portfolios/cached';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';
import type { AdminPromptGroupItem } from '@/lib/prompt-groups/server';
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
  const cachedModels = getCachedAvailableModels();
  const hasDb = Boolean(process.env.DATABASE_URL?.trim());

  let initialJobsError: string | null = null;
  const [
    summaryResult,
    submissionsResult,
    approvalsResult,
    jobsResult,
    metadataSummary,
    discoveredModels,
  ] = await Promise.all([
    hasDb ? getCachedAdminPortfolios().catch(() => null) : Promise.resolve(null),
    hasDb
      ? listAdminPromptSubmissions(getDb(), 'all').catch(() => null)
      : Promise.resolve(null),
    hasDb
      ? listCommunityApprovals(getDb(), 'pending_review').catch(() => null)
      : Promise.resolve(null),
    hasDb
      ? listAdminGenerationJobs(getDb(), 20).catch((err) => {
          console.error('Failed to load generation jobs on /admin:', err);
          initialJobsError =
            err instanceof Error
              ? err.message
              : 'Failed to load generation jobs.';
          return null;
        })
      : Promise.resolve(null),
    hasDb
      ? getAdminMetadataSummary(getDb()).catch(() => null)
      : Promise.resolve(null),
    !cachedModels && configuredProviders.length > 0
      ? discoverAvailableModels().catch(() => null)
      : Promise.resolve(cachedModels),
  ]);

  const initialMetadataSummary: AdminMetadataSummary | null = metadataSummary;

  const initialAvailableModels = discoveredModels;
  const portfolios: AdminPortfolioListItem[] = summaryResult?.portfolios ?? [];
  const promptGroups: AdminPromptGroupItem[] =
    summaryResult?.prompt_groups ?? [];
  const lastSyncAt: string | null = summaryResult?.last_sync_at ?? null;
  const initialSubmissions: AdminPromptSubmissionItem[] =
    submissionsResult?.submissions ?? [];
  const initialPendingSubmissionsCount = submissionsResult?.pending_count ?? 0;
  const initialApprovals: CommunityApprovalItem[] =
    approvalsResult?.approvals ?? [];
  const initialPendingApprovalsCount = approvalsResult?.pending_count ?? 0;
  const initialJobs: GenerationJobItem[] = jobsResult?.jobs ?? [];

  return (
    <AdminClient
      initialPortfolios={portfolios}
      initialPromptGroups={promptGroups}
      initialLastSyncAt={lastSyncAt}
      configuredProviders={configuredProviders}
      initialAvailableModels={initialAvailableModels}
      passwordGateEnabled={passwordGateEnabled}
      initialSubmissions={initialSubmissions}
      initialPendingSubmissionsCount={initialPendingSubmissionsCount}
      initialApprovals={initialApprovals}
      initialPendingApprovalsCount={initialPendingApprovalsCount}
      initialJobs={initialJobs}
      initialJobsError={initialJobsError}
      initialMetadataSummary={initialMetadataSummary}
    />
  );
}
