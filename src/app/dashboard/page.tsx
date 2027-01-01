import { redirect } from 'next/navigation';
import { DashboardWorkspaceClient } from '@/components/dashboard/dashboard-workspace-client';
import { getDb } from '@/db';
import { getAuthenticatedUser } from '@/lib/auth/user';
import { getUserOpenRouterKeyMeta } from '@/lib/byok/openrouter';
import { listAdminGenerationJobs } from '@/lib/jobs/service';
import { getConsumerOpenRouterModels } from '@/lib/llm/discovery';
import { listUserPortfoliosDashboard } from '@/lib/portfolios/user-service';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect('/auth/sign-in?next=/dashboard');
  }

  const db = getDb();
  const [keyMeta, portfolioData, jobsData] = await Promise.all([
    getUserOpenRouterKeyMeta(db, user.id).catch(() => ({
      connected: false,
      key_last4: null,
      key_label: null,
      credit_limit_remaining: null,
      validated_at: null,
    })),
    listUserPortfoliosDashboard(db, user.id).catch(() => ({
      prompt_groups: [],
      portfolios: [],
    })),
    listAdminGenerationJobs(db, 20, { ownerUserId: user.id }).catch(() => ({
      jobs: [],
      active_count: 0,
    })),
  ]);

  const models = getConsumerOpenRouterModels();

  return (
    <DashboardWorkspaceClient
      user={user}
      initialKeyMeta={keyMeta}
      initialPromptGroups={portfolioData.prompt_groups}
      initialJobs={jobsData.jobs}
      models={models}
    />
  );
}
