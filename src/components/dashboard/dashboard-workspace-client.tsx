'use client';

import { useCallback, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { AppNav } from '@/components/app-nav';
import { ByokModal } from '@/components/dashboard/byok-modal';
import { UserPortfoliosList } from '@/components/dashboard/user-portfolios-list';
import { UserPromptRunner } from '@/components/dashboard/user-prompt-runner';
import type { AuthenticatedConsumerUser } from '@/lib/auth/user';
import type { UserOpenRouterKeyMeta } from '@/lib/byok/openrouter';
import type { GenerationJobItem } from '@/lib/jobs/types';
import type { ModelPreset } from '@/lib/llm/models';
import type { UserPromptGroupItem } from '@/lib/portfolios/user-service';

interface DashboardWorkspaceClientProps {
  user: AuthenticatedConsumerUser;
  initialKeyMeta: UserOpenRouterKeyMeta;
  initialPromptGroups: UserPromptGroupItem[];
  initialJobs: GenerationJobItem[];
  models: ModelPreset[];
}

export function DashboardWorkspaceClient({
  user,
  initialKeyMeta,
  initialPromptGroups,
  initialJobs,
  models,
}: DashboardWorkspaceClientProps) {
  const [keyMeta, setKeyMeta] = useState<UserOpenRouterKeyMeta>(initialKeyMeta);
  const [promptGroups, setPromptGroups] =
    useState<UserPromptGroupItem[]>(initialPromptGroups);
  const [jobs, setJobs] = useState<GenerationJobItem[]>(initialJobs);
  const [byokOpen, setByokOpen] = useState(false);

  const defaultAuthorName =
    user.name?.trim() || user.email.split('@')[0]?.trim() || 'Member';

  const refreshJobs = useCallback(async () => {
    const res = await fetch('/api/my/jobs', { cache: 'no-store' });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as {
      jobs?: GenerationJobItem[];
    };
    if (Array.isArray(body.jobs)) {
      setJobs(body.jobs);
    }
  }, []);

  const refreshPortfolios = useCallback(async () => {
    const res = await fetch('/api/my/portfolios', { cache: 'no-store' });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as {
      prompt_groups?: UserPromptGroupItem[];
    };
    if (Array.isArray(body.prompt_groups)) {
      setPromptGroups(body.prompt_groups);
    }
  }, []);

  const handlePortfolioLocked = useCallback(async () => {
    await Promise.all([refreshPortfolios(), refreshJobs()]);
  }, [refreshPortfolios, refreshJobs]);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="dashboard" />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <header className="flex flex-col gap-3 border-b border-zinc-200/80 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              My Dashboard
            </h1>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Paper-portfolio AI benchmarking only — not investment advice.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setByokOpen(true)}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 self-start rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:self-auto ${
              keyMeta.connected
                ? 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800 hover:border-emerald-300 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-amber-200/80 bg-amber-50/70 text-amber-900 hover:border-amber-300 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
            }`}
          >
            <KeyRound aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {keyMeta.connected ? (
              <span className="font-mono tabular-nums">
                OpenRouter · ••••{keyMeta.key_last4}
                {keyMeta.credit_limit_remaining !== null
                  ? ` · $${keyMeta.credit_limit_remaining.toFixed(2)}`
                  : ''}
              </span>
            ) : (
              <span>OpenRouter Key: Not connected</span>
            )}
          </button>
        </header>

        <UserPromptRunner
          models={models}
          byokConnected={keyMeta.connected}
          jobs={jobs}
          promptGroups={promptGroups}
          onOpenByokModal={() => setByokOpen(true)}
          onRefreshJobs={refreshJobs}
          onPortfolioLocked={handlePortfolioLocked}
        />

        <UserPortfoliosList
          promptGroups={promptGroups}
          defaultAuthorName={defaultAuthorName}
          onChanged={refreshPortfolios}
        />
      </main>

      <ByokModal
        open={byokOpen}
        keyMeta={keyMeta}
        onClose={() => setByokOpen(false)}
        onKeyMetaChange={setKeyMeta}
      />
    </div>
  );
}
