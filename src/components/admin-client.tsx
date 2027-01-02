'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Lock, RefreshCw, X } from 'lucide-react';
import type { PreviewItemResponse } from '@/app/api/portfolios/preview/route';
import { AdminApprovalsPanel } from '@/components/admin/admin-approvals-panel';
import { AdminJobsPanel } from '@/components/admin/admin-jobs-panel';
import { AdminPortfoliosTree } from '@/components/admin/admin-portfolios-tree';
import { AdminSettingsPanel } from '@/components/admin/admin-settings-panel';
import { AdminSubmissionsPanel } from '@/components/admin/admin-submissions-panel';
import type { CommunityApprovalItem } from '@/lib/admin/community-approvals';
import { AppNav } from '@/components/app-nav';
import { dispatchNavStart } from '@/components/nav-progress';
import {
  formatDisplayDate,
  formatModelLabel,
  formatTimestampCompact,
} from '@/lib/format';
import { isActiveJobStatus, type GenerationJobItem } from '@/lib/jobs/types';
import {
  formatProviderLabel,
  type AvailableModelsResult,
  type LlmProvider,
} from '@/lib/llm/models';
import type { AdminMetadataSummary } from '@/lib/market-data/metadata';
import {
  formatCurrencyAmount,
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';
import { parseManualPortfolioJson } from '@/lib/portfolios/manual-json';
import {
  applyAiReplacementsToPreview,
  applyManualTickerSubstitution,
  type PortfolioValidationPreview,
  type VerifiedTickerPayload,
} from '@/lib/portfolios/preview-helpers';
import type { AdminPortfolioListItem } from '@/lib/portfolios/service';
import type { SingleTickerVerifyResult } from '@/lib/portfolios/validator';
import {
  CANONICAL_UNIVERSE_LABELS,
  cleanGroupDisplayTitle,
  inferPromptPolarity,
  inferUniverseLabel,
  normalizePromptForHash,
} from '@/lib/prompt-groups/helpers';
import type { AdminPromptGroupItem } from '@/lib/prompt-groups/server';
import type { AdminPromptSubmissionItem } from '@/lib/submissions/service';
import type {
  PromptGroupPolarity,
  PromptGroupVisibility,
  PromptSubmissionStatus,
  RejectedSymbolAudit,
} from '@/db/schema';

export type AdminTabKey =
  | 'generate'
  | 'portfolios'
  | 'submissions'
  | 'approvals'
  | 'settings';

const ADMIN_TABS: readonly AdminTabKey[] = [
  'generate',
  'portfolios',
  'submissions',
  'approvals',
  'settings',
] as const;

export function parseAdminTabParam(value: string | null | undefined): AdminTabKey {
  if (
    value === 'generate' ||
    value === 'portfolios' ||
    value === 'submissions' ||
    value === 'approvals' ||
    value === 'settings'
  ) {
    return value;
  }
  return 'generate';
}

const SAMPLE_MANUAL_JSON_IN = `[
  { "symbol": "CDSL", "weight_pct": 25, "rationale": "Debt-free monopoly depository." },
  { "symbol": "MCX", "weight_pct": 25, "rationale": "Net-cash commodity exchange." },
  { "symbol": "IEX", "weight_pct": 25, "rationale": "Zero-debt power exchange." },
  { "symbol": "DATAPATTNS", "weight_pct": 25, "rationale": "Cash-rich defense electronics." }
]`;

const SAMPLE_MANUAL_JSON_US = `[
  { "symbol": "AAPL", "weight_pct": 25, "rationale": "Ecosystem lock-in and strong free cash flow." },
  { "symbol": "MSFT", "weight_pct": 25, "rationale": "Enterprise cloud and AI software durability." },
  { "symbol": "NVDA", "weight_pct": 25, "rationale": "Leading data-center GPU compute platform." },
  { "symbol": "BRK-B", "weight_pct": 25, "rationale": "Diversified cash-generative balance sheet." }
]`;

interface AdminClientProps {
  initialPortfolios: AdminPortfolioListItem[];
  initialPromptGroups?: AdminPromptGroupItem[];
  initialLastSyncAt: string | null;
  configuredProviders: LlmProvider[];
  initialAvailableModels: AvailableModelsResult | null;
  passwordGateEnabled: boolean;
  initialSubmissions?: AdminPromptSubmissionItem[];
  initialPendingSubmissionsCount?: number;
  initialApprovals?: CommunityApprovalItem[];
  initialPendingApprovalsCount?: number;
  initialJobs?: GenerationJobItem[];
  initialJobsError?: string | null;
  initialMetadataSummary?: AdminMetadataSummary | null;
}

export function AdminClient({
  initialPortfolios,
  initialPromptGroups = [],
  initialLastSyncAt,
  configuredProviders,
  initialAvailableModels,
  passwordGateEnabled,
  initialSubmissions = [],
  initialPendingSubmissionsCount = 0,
  initialApprovals = [],
  initialPendingApprovalsCount = 0,
  initialJobs = [],
  initialJobsError = null,
  initialMetadataSummary = null,
}: AdminClientProps) {
  const router = useRouter();
  const generatorCardRef = useRef<HTMLElement | null>(null);
  const previewCardRef = useRef<HTMLElement | null>(null);

  const [activeTab, setActiveTabState] = useState<AdminTabKey>('generate');

  const setActiveTab = useCallback((nextTab: AdminTabKey) => {
    setActiveTabState(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', nextTab);
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`
      );
    }
  }, []);

  useEffect(() => {
    const syncFromLocation = () => {
      const params = new URLSearchParams(window.location.search);
      setActiveTabState(parseAdminTabParam(params.get('tab')));
    };
    syncFromLocation();
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, []);

  const mintLockKey = useCallback((): string => {
    if (
      typeof crypto !== 'undefined' &&
      typeof crypto.randomUUID === 'function'
    ) {
      return crypto.randomUUID();
    }
    return '';
  }, []);

  const emptyModelsResult: AvailableModelsResult = {
    models: [],
    configuredProviders,
    providerStatus: [],
    warnings: [],
  };

  // Tab 1: Generate — New Portfolio
  const [selectedMarket, setSelectedMarket] = useState<MarketCode>('IN');
  const [inputMode, setInputMode] = useState<'api' | 'manual'>('api');
  const [availableModels, setAvailableModels] = useState<AvailableModelsResult>(
    initialAvailableModels ?? emptyModelsResult
  );
  const [loadingModels, setLoadingModels] = useState<boolean>(
    configuredProviders.length > 0 && initialAvailableModels === null
  );
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [promptText, setPromptText] = useState('');
  const [selectedModels, setSelectedModels] = useState<string[]>(() =>
    initialAvailableModels && initialAvailableModels.models.length > 0
      ? [initialAvailableModels.models[0].id]
      : []
  );
  const [manualTitle, setManualTitle] = useState('');
  const [manualPromptText, setManualPromptText] = useState('');
  const [manualModelId, setManualModelId] = useState('gemini-4-neon');
  const [manualJsonText, setManualJsonText] = useState('');
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [lastPreviewWithWebSearch, setLastPreviewWithWebSearch] =
    useState(true);

  // Async Generation Jobs tray
  const [jobs, setJobs] = useState<GenerationJobItem[]>(initialJobs);
  const [enqueuingJob, setEnqueuingJob] = useState(false);
  const [jobNotice, setJobNotice] = useState<string | null>(null);
  const [jobsError, setJobsError] = useState<string | null>(initialJobsError);
  const [refreshingJobs, setRefreshingJobs] = useState(false);
  const [jobActionId, setJobActionId] = useState<string | null>(null);
  const [clearingFinishedJobs, setClearingFinishedJobs] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  // Validation Preview
  const [loadingMode, setLoadingMode] = useState<'api' | 'manual' | null>(null);
  const [previews, setPreviews] = useState<PreviewItemResponse[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const [lockIdempotencyKey, setLockIdempotencyKey] = useState('');
  const [lockingModelId, setLockingModelId] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);
  const [swapInputs, setSwapInputs] = useState<Record<string, string>>({});
  const [swapErrors, setSwapErrors] = useState<Record<string, string>>({});
  const [verifyingSwapSymbol, setVerifyingSwapSymbol] = useState<string | null>(
    null
  );
  const [fillingMissingModelId, setFillingMissingModelId] = useState<
    string | null
  >(null);
  const [fillError, setFillError] = useState<string | null>(null);
  const [acknowledgedStaleWarning, setAcknowledgedStaleWarning] =
    useState(false);

  // Portfolios & Groups state
  const [portfolios, setPortfolios] =
    useState<AdminPortfolioListItem[]>(initialPortfolios);
  const [promptGroups, setPromptGroups] =
    useState<AdminPromptGroupItem[]>(initialPromptGroups);
  const [lockGroupSelection, setLockGroupSelection] = useState<string>('NEW');
  const [lockNewGroupTitle, setLockNewGroupTitle] = useState('');
  const [lockNewGroupUniverse, setLockNewGroupUniverse] = useState('');
  const [lockNewGroupPolarity, setLockNewGroupPolarity] =
    useState<PromptGroupPolarity>('long');
  const [lockNewGroupVisibility, setLockNewGroupVisibility] =
    useState<PromptGroupVisibility>('hidden');

  const [togglingGroupVisibilityId, setTogglingGroupVisibilityId] = useState<
    string | null
  >(null);
  const [togglingPortfolioVisibilityId, setTogglingPortfolioVisibilityId] =
    useState<string | null>(null);
  const [visibilityNotice, setVisibilityNotice] = useState<string | null>(null);
  const [reassigningPortfolioId, setReassigningPortfolioId] = useState<
    string | null
  >(null);
  const [savingGroupId, setSavingGroupId] = useState<string | null>(null);
  const [groupManageError, setGroupManageError] = useState<string | null>(null);
  const [savingRenameSlug, setSavingRenameSlug] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Global sync & settings state
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(
    initialLastSyncAt
  );
  const [syncingMode, setSyncingMode] = useState<'sync' | 'rebackfill' | null>(
    null
  );
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [metadataSummary, setMetadataSummary] =
    useState<AdminMetadataSummary | null>(initialMetadataSummary);
  const [lockingSession, setLockingSession] = useState(false);

  // Prompt Submissions queue
  const [submissions, setSubmissions] =
    useState<AdminPromptSubmissionItem[]>(initialSubmissions);
  const [pendingSubmissionsCount, setPendingSubmissionsCount] = useState(
    initialPendingSubmissionsCount
  );
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [updatingSubmissionId, setUpdatingSubmissionId] = useState<
    string | null
  >(null);
  const [deletingSubmissionId, setDeletingSubmissionId] = useState<
    string | null
  >(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [activeSubmissionId, setActiveSubmissionId] = useState<string | null>(
    null
  );

  // Community Approvals queue
  const [approvals, setApprovals] =
    useState<CommunityApprovalItem[]>(initialApprovals);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(
    initialPendingApprovalsCount
  );
  const [loadingApprovals, setLoadingApprovals] = useState(false);
  const [approvalsError, setApprovalsError] = useState<string | null>(null);
  const [approvalsFilter, setApprovalsFilter] = useState<
    'pending_review' | 'all'
  >('pending_review');

  const handleUnauthorizedResponse = useCallback((res: Response): boolean => {
    if (res.status === 401) {
      dispatchNavStart();
      window.location.assign('/admin');
      return true;
    }
    return false;
  }, []);

  function applyModelsPayload(next: AvailableModelsResult) {
    setAvailableModels(next);
    setSelectedModels((prev) => {
      const validIds = new Set(next.models.map((m) => m.id));
      const firstKept = prev.find((id) => validIds.has(id));
      if (firstKept) return [firstKept];
      return next.models.length > 0 ? [next.models[0].id] : [];
    });
  }

  useEffect(() => {
    if (configuredProviders.length === 0 || initialAvailableModels !== null) {
      return;
    }
    let cancelled = false;
    async function loadModelsOnMount() {
      try {
        const res = await fetch('/api/llm/models', { cache: 'no-store' });
        if (cancelled) return;
        if (handleUnauthorizedResponse(res)) return;
        if (!res.ok) return;
        const next = (await res.json()) as AvailableModelsResult;
        if (!cancelled) {
          applyModelsPayload(next);
        }
      } catch {
        if (!cancelled) {
          setApiError('Unable to check available LLM keys.');
        }
      } finally {
        if (!cancelled) {
          setLoadingModels(false);
        }
      }
    }
    void loadModelsOnMount();
    return () => {
      cancelled = true;
    };
  }, [
    configuredProviders.length,
    handleUnauthorizedResponse,
    initialAvailableModels,
  ]);

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => isActiveJobStatus(j.status)).length,
    [jobs]
  );
  const hasActiveJobs = activeJobsCount > 0;

  useEffect(() => {
    if (!hasActiveJobs) return;
    let cancelled = false;
    let consecutiveFailures = 0;

    const poll = async () => {
      try {
        const res = await fetch('/api/admin/jobs', { cache: 'no-store' });
        if (cancelled) return;
        if (handleUnauthorizedResponse(res)) return;
        if (!res.ok) {
          consecutiveFailures++;
          if (consecutiveFailures >= 2) {
            setJobsError(
              `Unable to refresh job status (HTTP ${res.status}). Click Refresh or check server logs.`
            );
          }
          return;
        }
        const body = (await res.json().catch(() => ({}))) as {
          jobs?: GenerationJobItem[];
        };
        if (!cancelled && Array.isArray(body.jobs)) {
          consecutiveFailures = 0;
          setJobsError(null);
          setJobs(body.jobs);
          if (!body.jobs.some((j) => j.status === 'queued')) {
            setJobNotice(null);
          }
        }
      } catch {
        if (cancelled) return;
        consecutiveFailures++;
        if (consecutiveFailures >= 2) {
          setJobsError(
            'Unable to refresh job status (network error). Click Refresh to retry.'
          );
        }
      }
    };

    const initialTimer = window.setTimeout(() => {
      void poll();
    }, 1000);
    const pollInterval = window.setInterval(() => {
      void poll();
    }, 3000);
    const tickInterval = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(pollInterval);
      window.clearInterval(tickInterval);
    };
  }, [hasActiveJobs, handleUnauthorizedResponse]);

  function upsertJobsIntoList(incoming: GenerationJobItem[]) {
    setJobs((prev) => {
      const byId = new Map(prev.map((j) => [j.id, j]));
      for (const item of incoming) {
        byId.set(item.id, item);
      }
      return Array.from(byId.values())
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 20);
    });
  }

  function selectModel(modelId: string) {
    if (enqueuingJob || loadingMode !== null) return;
    setSelectedModels([modelId]);
  }

  async function handleRefreshModels() {
    setRefreshingModels(true);
    setApiError(null);
    try {
      const res = await fetch('/api/llm/models?refresh=1', {
        cache: 'no-store',
      });
      if (handleUnauthorizedResponse(res)) return;
      if (!res.ok) {
        setApiError('Failed to check available models.');
        return;
      }
      const next = (await res.json()) as AvailableModelsResult;
      applyModelsPayload(next);
    } catch {
      setApiError('Network error while checking available models.');
    } finally {
      setRefreshingModels(false);
      setLoadingModels(false);
    }
  }

  async function enqueueGenerationJobs(
    useWebSearch: boolean,
    overrideModels?: string[]
  ) {
    if (enqueuingJob) return;
    setApiError(null);
    setJobNotice(null);
    setJobsError(null);

    const targetModels = overrideModels ?? selectedModels;
    if (availableModels.models.length === 0) {
      setApiError(
        'No LLM API keys configured on the server. Add a provider key or switch to Import JSON.'
      );
      return;
    }
    if (!promptText.trim()) {
      setApiError('Enter an investment prompt first.');
      return;
    }
    if (targetModels.length === 0) {
      setApiError('Select at least one model.');
      return;
    }

    const providers: Record<string, LlmProvider> = {};
    const apiModels: Record<string, string> = {};
    for (const modelId of targetModels) {
      const hit = availableModels.models.find((m) => m.id === modelId);
      if (hit) {
        providers[modelId] = hit.provider;
        apiModels[modelId] = hit.apiModel;
      }
    }

    setEnqueuingJob(true);
    setLastPreviewWithWebSearch(useWebSearch);
    try {
      const res = await fetch('/api/admin/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: promptText.trim(),
          models: targetModels,
          providers,
          api_models: apiModels,
          web_search_enabled: useWebSearch,
          market: selectedMarket,
          submission_id: activeSubmissionId,
          idempotency_key: mintLockKey() || undefined,
        }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        jobs?: GenerationJobItem[];
      };
      if (!res.ok) {
        setApiError(body.error ?? 'Failed to enqueue generation job.');
        return;
      }
      const created = body.jobs ?? [];
      if (created.length > 0) {
        upsertJobsIntoList(created);
        setNowTickMs(Date.now());
        setJobNotice(
          created.some((j) => j.status === 'failed')
            ? 'Job saved, but worker dispatch failed — check error in Active & Recent Jobs below.'
            : `Queued ${created.length} job${created.length === 1 ? '' : 's'} on Neon Functions. You can safely leave or reload this page.`
        );
      }
    } catch {
      setApiError('Network error while queuing generation job.');
    } finally {
      setEnqueuingJob(false);
    }
  }

  async function handleRefreshJobs() {
    if (refreshingJobs) return;
    setRefreshingJobs(true);
    setJobsError(null);
    try {
      const res = await fetch('/api/admin/jobs', { cache: 'no-store' });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        jobs?: GenerationJobItem[];
      };
      if (!res.ok) {
        setJobsError(body.error ?? 'Failed to refresh jobs.');
        return;
      }
      setJobs(body.jobs ?? []);
      setNowTickMs(Date.now());
    } catch {
      setJobsError('Network error while refreshing jobs.');
    } finally {
      setRefreshingJobs(false);
    }
  }

  async function handleCancelJob(jobId: string) {
    if (jobActionId !== null) return;
    setJobActionId(jobId);
    setJobsError(null);
    try {
      const res = await fetch(`/api/admin/jobs/${jobId}/cancel`, {
        method: 'POST',
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        job?: GenerationJobItem;
      };
      if (!res.ok) {
        setJobsError(body.error ?? 'Failed to cancel job.');
        return;
      }
      if (body.job) upsertJobsIntoList([body.job]);
    } catch {
      setJobsError('Network error while cancelling job.');
    } finally {
      setJobActionId(null);
    }
  }

  async function handleRetryJob(jobId: string) {
    if (jobActionId !== null) return;
    setJobActionId(jobId);
    setJobsError(null);
    try {
      const res = await fetch(`/api/admin/jobs/${jobId}/retry`, {
        method: 'POST',
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        job?: GenerationJobItem;
      };
      if (body.job) {
        upsertJobsIntoList([body.job]);
        setNowTickMs(Date.now());
      }
      if (!res.ok) {
        setJobsError(body.error ?? 'Failed to retry job.');
      }
    } catch {
      setJobsError('Network error while retrying job.');
    } finally {
      setJobActionId(null);
    }
  }

  function handleLoadJobPreview(job: GenerationJobItem) {
    if (!job.preview_json) return;
    const note =
      job.web_search_enabled && job.actual_web_search_used === false
        ? 'Generated without live web search (unsupported or unused by provider).'
        : undefined;
    setPreviews([
      {
        model_id: job.model_id,
        status: 'ok',
        preview: job.preview_json,
        ...(note ? { note } : {}),
      },
    ]);
    setActivePreviewIdx(0);
    setActiveJobId(job.id);
    setLockIdempotencyKey(mintLockKey());
    setSwapInputs({});
    setSwapErrors({});
    setFillError(null);
    setLockError(null);
    setAcknowledgedStaleWarning(false);
    if (job.submission_id) {
      setActiveSubmissionId(job.submission_id);
    }
    setActiveTab('generate');
    window.setTimeout(() => {
      previewCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 50);
  }

  async function handleDeleteJob(jobId: string) {
    if (jobActionId !== null || clearingFinishedJobs) return;
    setJobActionId(jobId);
    setJobsError(null);
    try {
      const res = await fetch(`/api/admin/jobs/${jobId}`, {
        method: 'DELETE',
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setJobsError(body.error ?? 'Failed to delete job.');
        return;
      }
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (activeJobId === jobId) setActiveJobId(null);
    } catch {
      setJobsError('Network error while deleting job.');
    } finally {
      setJobActionId(null);
    }
  }

  async function handleClearFinishedJobs() {
    if (clearingFinishedJobs || jobActionId !== null) return;
    setClearingFinishedJobs(true);
    setJobsError(null);
    try {
      const res = await fetch('/api/admin/jobs', { method: 'DELETE' });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setJobsError(body.error ?? 'Failed to clear finished jobs.');
        return;
      }
      setJobs((prev) => prev.filter((j) => isActiveJobStatus(j.status)));
      setActiveJobId(null);
    } catch {
      setJobsError('Network error while clearing finished jobs.');
    } finally {
      setClearingFinishedJobs(false);
    }
  }

  async function handleGenerateSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await enqueueGenerationJobs(webSearchEnabled);
  }

  async function handleManualValidate() {
    if (loadingMode !== null) return;
    setManualError(null);
    setLockError(null);

    let parsed: ReturnType<typeof parseManualPortfolioJson>;
    try {
      parsed = parseManualPortfolioJson(manualJsonText);
    } catch (err) {
      setManualError(
        err instanceof Error ? err.message : 'Invalid JSON payload.'
      );
      return;
    }

    const effectivePrompt =
      manualPromptText.trim() ||
      parsed.prompt_text ||
      promptText.trim() ||
      manualTitle.trim() ||
      parsed.title ||
      'Manual JSON import';
    const effectiveModel = (
      manualModelId.trim() ||
      parsed.model_id ||
      'manual-import'
    )
      .trim()
      .toLowerCase();
    const effectiveTitle = (
      manualTitle.trim() ||
      parsed.title ||
      effectivePrompt
    ).slice(0, 140);

    setLoadingMode('manual');
    try {
      const res = await fetch('/api/portfolios/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'manual',
          title: effectiveTitle,
          prompt_text: effectivePrompt,
          model_id: effectiveModel,
          market: selectedMarket,
          model_provider: effectiveModel.toLowerCase().includes('claude')
            ? 'anthropic'
            : effectiveModel.toLowerCase().includes('gemini')
              ? 'google'
              : 'manual',
          holdings: parsed.holdings,
        }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        previews?: PreviewItemResponse[];
      };
      if (!res.ok) {
        setManualError(body.error ?? 'Failed to validate manual JSON.');
      } else {
        setPreviews(body.previews ?? []);
        setActivePreviewIdx(0);
        setActiveJobId(null);
        setLockIdempotencyKey(mintLockKey());
        setSwapInputs({});
        setSwapErrors({});
        setFillError(null);
        setAcknowledgedStaleWarning(false);
        window.setTimeout(() => {
          previewCardRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'start',
          });
        }, 50);
      }
    } catch {
      setManualError('Network error while validating JSON.');
    } finally {
      setLoadingMode(null);
    }
  }

  function updateActiveOkPreview(nextPreview: PortfolioValidationPreview) {
    setPreviews((prev) =>
      prev.map((item, idx) =>
        idx === activePreviewIdx && item.status === 'ok'
          ? { ...item, preview: nextPreview }
          : item
      )
    );
    setLockIdempotencyKey(mintLockKey());
  }

  async function handleSubstituteTicker(omittedSymbol: string) {
    if (
      verifyingSwapSymbol !== null ||
      fillingMissingModelId !== null ||
      lockingModelId !== null
    ) {
      return;
    }
    const item = previews[activePreviewIdx];
    if (!item || item.status !== 'ok') return;

    const swapKey = `${activePreviewIdx}:${omittedSymbol}`;
    const candidateRaw = (swapInputs[swapKey] ?? '').trim().toUpperCase();
    const previewMarket = normalizeMarketCode(item.preview.market);
    if (!candidateRaw) {
      setSwapErrors((prev) => ({
        ...prev,
        [swapKey]:
          previewMarket === 'US'
            ? 'Enter a US ticker symbol (e.g. MSFT or BRK-B).'
            : 'Enter an NSE ticker symbol (e.g. TORNTPHARM).',
      }));
      return;
    }

    setVerifyingSwapSymbol(omittedSymbol);
    setSwapErrors((prev) => {
      const next = { ...prev };
      delete next[swapKey];
      return next;
    });
    setLockError(null);

    try {
      const res = await fetch('/api/portfolios/verify-ticker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: candidateRaw,
          market: previewMarket,
          benchmark_date: item.preview.t0_price_date ?? undefined,
        }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as
        | SingleTickerVerifyResult
        | { error?: string };

      if (!res.ok || !('ok' in body)) {
        const msg =
          'error' in body && body.error
            ? body.error
            : 'Ticker verification failed.';
        setSwapErrors((prev) => ({ ...prev, [swapKey]: msg }));
        return;
      }

      if (!body.ok) {
        setSwapErrors((prev) => ({ ...prev, [swapKey]: body.reason }));
        return;
      }

      const nextPreview = applyManualTickerSubstitution(
        item.preview,
        omittedSymbol,
        {
          symbol: body.symbol,
          yf_ticker: body.yf_ticker,
          company_name: body.company_name,
          entry_price: body.entry_price,
          price_date: body.price_date,
        }
      );
      updateActiveOkPreview(nextPreview);
      if (!nextPreview.stale_warning) setAcknowledgedStaleWarning(false);
      setSwapInputs((prev) => {
        const next = { ...prev };
        delete next[swapKey];
        return next;
      });
    } catch (err) {
      setSwapErrors((prev) => ({
        ...prev,
        [swapKey]:
          err instanceof Error
            ? err.message
            : 'Network error while verifying ticker.',
      }));
    } finally {
      setVerifyingSwapSymbol(null);
    }
  }

  async function handleAskAiFillMissing(
    item: Extract<PreviewItemResponse, { status: 'ok' }>
  ) {
    if (
      fillingMissingModelId !== null ||
      verifyingSwapSymbol !== null ||
      lockingModelId !== null
    ) {
      return;
    }
    const p = item.preview;
    const missingCount = Math.min(5, p.rejected_symbols.length);
    if (missingCount <= 0) return;

    const matchedPreset =
      availableModels.models.find((m) => m.id === p.model_id) ??
      availableModels.models[0];
    const effectiveModelId =
      matchedPreset && p.model_provider === 'manual'
        ? matchedPreset.id
        : p.model_id;

    setFillingMissingModelId(item.model_id);
    setFillError(null);
    setLockError(null);

    try {
      const excludeSymbols = [
        ...p.valid_holdings.map((h) => h.symbol),
        ...p.rejected_symbols.map((r) => r.symbol),
      ];
      const res = await fetch('/api/portfolios/replace-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: p.prompt_text,
          model_id: effectiveModelId,
          ...(matchedPreset
            ? {
                provider: matchedPreset.provider,
                api_model: matchedPreset.apiModel,
              }
            : {}),
          web_search_enabled: webSearchEnabled,
          market: normalizeMarketCode(p.market),
          missing_count: missingCount,
          exclude_symbols: excludeSymbols,
          benchmark_date: p.t0_price_date ?? undefined,
        }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        holdings?: VerifiedTickerPayload[];
        rejected_symbols?: RejectedSymbolAudit[];
      };

      if (!res.ok) {
        setFillError(body.error ?? 'Failed to fetch replacement tickers.');
        return;
      }

      const returnedHoldings = body.holdings ?? [];
      if (returnedHoldings.length === 0) {
        setFillError(
          'AI did not return any active NSE replacements. Try swapping manually or retrying.'
        );
        return;
      }

      const nextPreview = applyAiReplacementsToPreview(
        p,
        returnedHoldings,
        body.rejected_symbols ?? []
      );
      updateActiveOkPreview(nextPreview);
      if (!nextPreview.stale_warning) setAcknowledgedStaleWarning(false);
    } catch {
      setFillError('Network error while asking AI for replacements.');
    } finally {
      setFillingMissingModelId(null);
    }
  }

  async function handleLockPortfolio(
    item: Extract<PreviewItemResponse, { status: 'ok' }>
  ) {
    if (lockingModelId) return;
    setLockingModelId(item.model_id);
    setLockError(null);
    const p = item.preview;

    try {
      const res = await fetch('/api/portfolios/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(lockIdempotencyKey ? { idempotency_key: lockIdempotencyKey } : {}),
          ...(activeJobId ? { source_job_id: activeJobId } : {}),
          title: p.title,
          prompt_text: p.prompt_text,
          model_id: p.model_id,
          model_provider: p.model_provider,
          web_search_enabled: p.web_search_enabled,
          generation_mode: p.generation_mode,
          market: normalizeMarketCode(p.market),
          methodology_notes: p.methodology_notes ?? null,
          reasoning_trace: p.reasoning_trace ?? null,
          reasoning_type: p.reasoning_type ?? null,
          cited_sources: p.cited_sources ?? null,
          search_queries: p.search_queries ?? null,
          excluded_candidates: p.excluded_candidates ?? null,
          limitations: p.limitations ?? null,
          prompt_group_id:
            lockGroupSelection !== 'NEW' ? lockGroupSelection : null,
          initialVisibility:
            lockGroupSelection === 'NEW' ? lockNewGroupVisibility : undefined,
          new_prompt_group:
            lockGroupSelection === 'NEW'
              ? {
                  display_title:
                    lockNewGroupTitle.trim() ||
                    cleanGroupDisplayTitle(p.title, p.prompt_text),
                  universe_label: lockNewGroupUniverse.trim() || null,
                  polarity: lockNewGroupPolarity,
                  initialVisibility: lockNewGroupVisibility,
                }
              : null,
          t0_price_date: p.t0_price_date,
          benchmark_symbol: p.benchmark_symbol,
          benchmark_entry_price: p.benchmark_entry_price,
          rejected_symbols: p.rejected_symbols,
          holdings: p.valid_holdings.map((h) => ({
            symbol: h.symbol,
            yf_ticker: h.yf_ticker,
            company_name: h.company_name,
            weight_pct: h.weight_pct,
            entry_price: h.entry_price,
            units: h.units,
            rationale: h.rationale,
            weight_rationale: h.weight_rationale ?? null,
            source_urls: h.source_urls ?? null,
          })),
        }),
      });

      if (handleUnauthorizedResponse(res)) {
        setLockingModelId(null);
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        portfolio?: { slug: string };
      };
      if (!res.ok || !body.portfolio) {
        setLockError(
          body.message ?? body.error ?? 'Failed to lock portfolio.'
        );
        setLockingModelId(null);
        return;
      }

      if (activeSubmissionId) {
        await fetch(`/api/admin/submissions/${activeSubmissionId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'used' }),
        }).catch(() => undefined);
      }

      if (activeJobId) {
        await fetch(`/api/admin/jobs/${activeJobId}`, {
          method: 'DELETE',
        }).catch(() => undefined);
      }

      router.push(`/portfolio/${body.portfolio.slug}`);
      router.refresh();
    } catch {
      setLockError('Network error while locking portfolio.');
      setLockingModelId(null);
    }
  }

  async function handleSyncPrices(forceBenchmarkRebackfill: boolean) {
    if (syncingMode) return;
    setSyncingMode(forceBenchmarkRebackfill ? 'rebackfill' : 'sync');
    setSyncMessage(null);
    setSyncError(null);
    try {
      const res = await fetch('/api/sync/prices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force_benchmark_rebackfill: forceBenchmarkRebackfill,
        }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        benchmarkRebackfilled?: boolean;
        sync?: {
          tickersSucceeded: number;
          rowsUpserted: number;
          latestTradeDate: string | null;
        };
      };
      if (!res.ok) {
        setSyncError(body.error ?? 'Price refresh failed.');
      } else {
        setLastSyncAt(new Date().toISOString());
        const suffix = body.benchmarkRebackfilled
          ? ' (Nifty 500 history rebuilt from Yahoo Finance)'
          : '';
        setSyncMessage(
          `Synced ${body.sync?.tickersSucceeded ?? 0} tickers (${body.sync?.rowsUpserted ?? 0} bars)${suffix}.`
        );
        router.refresh();
      }
    } catch {
      setSyncError('Network error during price refresh.');
    } finally {
      setSyncingMode(null);
    }
  }

  async function handleRenamePortfolio(
    slug: string,
    nextTitle: string
  ): Promise<boolean> {
    const trimmed = nextTitle.trim();
    if (!trimmed) {
      setRenameError('Title cannot be empty.');
      return false;
    }
    if (savingRenameSlug) return false;
    setSavingRenameSlug(slug);
    setRenameError(null);
    try {
      const res = await fetch(`/api/portfolios/${slug}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed }),
      });
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        portfolio?: { slug: string; title: string };
      };
      if (!res.ok || !body.portfolio) {
        setRenameError(body.error ?? `Failed to rename "${slug}".`);
        return false;
      }
      setPortfolios((prev) =>
        prev.map((p) =>
          p.slug === slug ? { ...p, title: body.portfolio!.title } : p
        )
      );
      router.refresh();
      return true;
    } catch {
      setRenameError('Network error while renaming portfolio.');
      return false;
    } finally {
      setSavingRenameSlug(null);
    }
  }

  async function handleDeletePortfolio(slug: string): Promise<boolean> {
    if (deletingSlug) return false;
    setDeletingSlug(slug);
    setDeleteError(null);
    try {
      const target = portfolios.find((p) => p.slug === slug);
      const res = await fetch(`/api/portfolios/${slug}`, { method: 'DELETE' });
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDeleteError(body.error ?? `Failed to delete "${slug}".`);
        return false;
      }
      setPortfolios((prev) => prev.filter((p) => p.slug !== slug));
      if (target?.prompt_group_id) {
        setPromptGroups((prev) =>
          prev.map((g) =>
            g.id === target.prompt_group_id
              ? { ...g, portfolio_count: Math.max(0, g.portfolio_count - 1) }
              : g
          )
        );
      }
      router.refresh();
      return true;
    } catch {
      setDeleteError('Network error while deleting portfolio.');
      return false;
    } finally {
      setDeletingSlug(null);
    }
  }

  async function handleToggleGroupVisibility(
    groupId: string,
    nextVisibility: PromptGroupVisibility
  ) {
    if (togglingGroupVisibilityId) return;
    setTogglingGroupVisibilityId(groupId);
    setGroupManageError(null);
    setVisibilityNotice(null);
    try {
      const res = await fetch(`/api/admin/prompt-groups/${groupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: nextVisibility }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        prompt_group?: AdminPromptGroupItem;
      };
      if (!res.ok || !body.prompt_group) {
        setGroupManageError(
          body.error ?? 'Failed to update prompt group visibility.'
        );
        return;
      }
      setPromptGroups((prev) =>
        prev.map((g) => (g.id === groupId ? body.prompt_group! : g))
      );
      setVisibilityNotice(
        `Saved "${body.prompt_group.display_title}": ${nextVisibility === 'public' ? 'Public' : 'Hidden'}.`
      );
      router.refresh();
    } catch {
      setGroupManageError('Network error while updating group visibility.');
    } finally {
      setTogglingGroupVisibilityId(null);
    }
  }

  async function handleTogglePortfolioVisibility(
    portfolioId: string,
    nextHidden: boolean
  ) {
    if (togglingPortfolioVisibilityId) return;
    setTogglingPortfolioVisibilityId(portfolioId);
    setGroupManageError(null);
    setVisibilityNotice(null);
    try {
      const res = await fetch(
        `/api/admin/portfolios/${portfolioId}/visibility`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_hidden: nextHidden }),
        }
      );
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        portfolio?: { id: string; is_hidden: boolean };
      };
      if (!res.ok || !body.portfolio) {
        setGroupManageError(
          body.error ?? 'Failed to update portfolio visibility.'
        );
        return;
      }
      const target = portfolios.find((p) => p.id === portfolioId);
      setPortfolios((prev) =>
        prev.map((p) =>
          p.id === portfolioId
            ? { ...p, is_hidden: body.portfolio!.is_hidden }
            : p
        )
      );
      setVisibilityNotice(
        `${nextHidden ? 'Hidden' : 'Unhidden'} "${target?.title ?? 'portfolio'}".`
      );
      router.refresh();
    } catch {
      setGroupManageError('Network error while updating portfolio visibility.');
    } finally {
      setTogglingPortfolioVisibilityId(null);
    }
  }

  async function handleSaveGroupEdit(
    groupId: string,
    payload: {
      display_title: string;
      universe_label: string | null;
      target_stock_count: number | null;
      polarity: PromptGroupPolarity;
      canonical_prompt: string;
    }
  ): Promise<boolean> {
    if (!payload.display_title.trim()) {
      setGroupManageError('Display title cannot be empty.');
      return false;
    }
    if (savingGroupId) return false;
    setSavingGroupId(groupId);
    setGroupManageError(null);
    try {
      const res = await fetch(`/api/admin/prompt-groups/${groupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          display_title: payload.display_title.trim(),
          universe_label: payload.universe_label,
          target_stock_count: payload.target_stock_count,
          polarity: payload.polarity,
          canonical_prompt: payload.canonical_prompt.trim(),
        }),
      });
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        prompt_group?: AdminPromptGroupItem;
      };
      if (!res.ok || !body.prompt_group) {
        setGroupManageError(body.error ?? 'Failed to update prompt group.');
        return false;
      }
      setPromptGroups((prev) =>
        prev.map((g) => (g.id === groupId ? body.prompt_group! : g))
      );
      setPortfolios((prev) =>
        prev.map((p) =>
          p.prompt_group_id === groupId
            ? { ...p, prompt_group_title: body.prompt_group!.display_title }
            : p
        )
      );
      router.refresh();
      return true;
    } catch {
      setGroupManageError('Network error while updating prompt group.');
      return false;
    } finally {
      setSavingGroupId(null);
    }
  }

  async function handleReassignPortfolioGroup(
    portfolioId: string,
    nextGroupId: string
  ): Promise<boolean> {
    if (reassigningPortfolioId) return false;
    setReassigningPortfolioId(portfolioId);
    setGroupManageError(null);
    const resolvedId = nextGroupId === '' ? null : nextGroupId;
    try {
      const res = await fetch(`/api/admin/portfolios/${portfolioId}/group`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt_group_id: resolvedId }),
      });
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        portfolio?: { id: string; prompt_group_id: string | null };
      };
      if (!res.ok || !body.portfolio) {
        setGroupManageError(
          body.error ?? 'Failed to reassign portfolio group.'
        );
        return false;
      }
      const prevPortfolio = portfolios.find((p) => p.id === portfolioId);
      const prevGroupId = prevPortfolio?.prompt_group_id ?? null;
      const nextTitle = resolvedId
        ? (promptGroups.find((g) => g.id === resolvedId)?.display_title ?? null)
        : null;
      setPortfolios((prev) =>
        prev.map((p) =>
          p.id === portfolioId
            ? {
                ...p,
                prompt_group_id: body.portfolio!.prompt_group_id,
                prompt_group_title: nextTitle,
              }
            : p
        )
      );
      if (prevGroupId !== resolvedId) {
        setPromptGroups((prev) =>
          prev.map((g) => {
            if (g.id === prevGroupId) {
              return {
                ...g,
                portfolio_count: Math.max(0, g.portfolio_count - 1),
              };
            }
            if (g.id === resolvedId) {
              return { ...g, portfolio_count: g.portfolio_count + 1 };
            }
            return g;
          })
        );
      }
      router.refresh();
      return true;
    } catch {
      setGroupManageError('Network error while reassigning portfolio group.');
      return false;
    } finally {
      setReassigningPortfolioId(null);
    }
  }

  async function handleRefreshSubmissions() {
    if (loadingSubmissions) return;
    setSubmissionError(null);
    setLoadingSubmissions(true);
    try {
      const res = await fetch('/api/admin/submissions?status=all', {
        cache: 'no-store',
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        submissions?: AdminPromptSubmissionItem[];
        pending_count?: number;
      };
      if (!res.ok) {
        setSubmissionError(body.error ?? 'Failed to refresh submissions.');
        return;
      }
      setSubmissions(body.submissions ?? []);
      if (typeof body.pending_count === 'number') {
        setPendingSubmissionsCount(body.pending_count);
      }
    } catch {
      setSubmissionError('Network error while loading submissions.');
    } finally {
      setLoadingSubmissions(false);
    }
  }

  function handleLoadSubmission(sub: AdminPromptSubmissionItem) {
    setInputMode('api');
    setPromptText(sub.prompt_text);
    setActiveSubmissionId(sub.id);
    setApiError(null);
    setActiveTab('generate');
    window.setTimeout(() => {
      generatorCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 50);
  }

  async function handleUpdateSubmissionStatus(
    id: string,
    status: PromptSubmissionStatus
  ) {
    if (updatingSubmissionId !== null) return;
    setUpdatingSubmissionId(id);
    setSubmissionError(null);
    try {
      const res = await fetch(`/api/admin/submissions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        submission?: AdminPromptSubmissionItem;
      };
      if (!res.ok || !body.submission) {
        setSubmissionError(body.error ?? 'Failed to update submission status.');
        return;
      }

      const prevRow = submissions.find((s) => s.id === id);
      if (prevRow && prevRow.status !== status) {
        if (prevRow.status === 'pending' && status !== 'pending') {
          setPendingSubmissionsCount((c) => Math.max(0, c - 1));
        } else if (prevRow.status !== 'pending' && status === 'pending') {
          setPendingSubmissionsCount((c) => c + 1);
        }
      }

      setSubmissions((prev) =>
        prev.map((s) => (s.id === id ? body.submission! : s))
      );
      if (activeSubmissionId === id && status !== 'pending') {
        setActiveSubmissionId(null);
      }
    } catch {
      setSubmissionError('Network error while updating submission.');
    } finally {
      setUpdatingSubmissionId(null);
    }
  }

  async function handleDeleteSubmission(id: string): Promise<boolean> {
    if (deletingSubmissionId !== null) return false;
    setDeletingSubmissionId(id);
    setSubmissionError(null);
    try {
      const res = await fetch(`/api/admin/submissions/${id}`, {
        method: 'DELETE',
      });
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSubmissionError(body.error ?? 'Failed to delete submission.');
        return false;
      }

      const removed = submissions.find((s) => s.id === id);
      if (removed?.status === 'pending') {
        setPendingSubmissionsCount((c) => Math.max(0, c - 1));
      }
      setSubmissions((prev) => prev.filter((s) => s.id !== id));
      if (activeSubmissionId === id) setActiveSubmissionId(null);
      return true;
    } catch {
      setSubmissionError('Network error while deleting submission.');
      return false;
    } finally {
      setDeletingSubmissionId(null);
    }
  }

  async function handleRefreshApprovals(
    statusFilter: 'pending_review' | 'all' = approvalsFilter
  ) {
    setApprovalsFilter(statusFilter);
    setLoadingApprovals(true);
    setApprovalsError(null);
    try {
      const res = await fetch(
        `/api/admin/community-approvals?status=${statusFilter}`,
        { cache: 'no-store' }
      );
      if (handleUnauthorizedResponse(res)) return;
      const body = (await res.json().catch(() => ({}))) as {
        approvals?: CommunityApprovalItem[];
        pending_count?: number;
        error?: string;
      };
      if (!res.ok) {
        setApprovalsError(
          body.error ?? 'Failed to load community approvals.'
        );
        return;
      }
      setApprovals(body.approvals ?? []);
      if (typeof body.pending_count === 'number') {
        setPendingApprovalsCount(body.pending_count);
      }
    } catch {
      setApprovalsError('Network error while loading community approvals.');
    } finally {
      setLoadingApprovals(false);
    }
  }

  async function handleModerateApproval(
    id: string,
    payload: {
      action: 'approve' | 'reject' | 'revoke';
      rejection_reason?: string;
      display_title?: string;
      universe_label?: string | null;
    }
  ): Promise<boolean> {
    setApprovalsError(null);
    try {
      const res = await fetch(
        `/api/admin/community-approvals/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (handleUnauthorizedResponse(res)) return false;
      const body = (await res.json().catch(() => ({}))) as {
        approval?: CommunityApprovalItem;
        error?: string;
      };
      if (!res.ok) {
        setApprovalsError(body.error ?? 'Failed to update approval status.');
        return false;
      }
      await handleRefreshApprovals(approvalsFilter);
      router.refresh();
      return true;
    } catch {
      setApprovalsError('Network error while moderating community group.');
      return false;
    }
  }

  async function handleSignOut() {
    await fetch('/api/gate/logout', { method: 'POST' });
    window.location.assign('/login');
  }

  async function handleLockAdminSession() {
    if (lockingSession) return;
    setLockingSession(true);
    try {
      await fetch('/api/admin/logout', { method: 'POST' });
      dispatchNavStart();
      window.location.assign('/admin');
    } finally {
      setLockingSession(false);
    }
  }

  const existingModelIds = useMemo(
    () =>
      Array.from(
        new Set(
          portfolios
            .map((p) => p.model_id.trim().toLowerCase())
            .filter(Boolean)
        )
      ).sort(),
    [portfolios]
  );

  const activePreview = previews[activePreviewIdx];

  useEffect(() => {
    if (!activePreview || activePreview.status !== 'ok') return;
    const previewMarket = normalizeMarketCode(activePreview.preview.market);
    const normPrompt = normalizePromptForHash(activePreview.preview.prompt_text);
    const matched = promptGroups.find(
      (g) =>
        normalizeMarketCode(g.market) === previewMarket &&
        normalizePromptForHash(g.canonical_prompt) === normPrompt
    );
    if (matched) {
      setLockGroupSelection(matched.id);
      setLockNewGroupTitle(matched.display_title);
      setLockNewGroupUniverse(matched.universe_label ?? '');
      setLockNewGroupPolarity(matched.polarity);
    } else {
      setLockGroupSelection('NEW');
      setLockNewGroupTitle(
        cleanGroupDisplayTitle(
          activePreview.preview.title,
          activePreview.preview.prompt_text
        )
      );
      setLockNewGroupUniverse(
        inferUniverseLabel(
          activePreview.preview.prompt_text,
          activePreview.preview.title
        ) ?? ''
      );
      setLockNewGroupPolarity(
        inferPromptPolarity(
          activePreview.preview.prompt_text,
          activePreview.preview.title
        )
      );
      setLockNewGroupVisibility('hidden');
    }
  }, [activePreview, promptGroups]);

  const unclassifiedCount = metadataSummary?.unclassified_cap_count ?? 0;

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav
        active="admin"
        showSignOut={passwordGateEnabled}
        onSignOut={handleSignOut}
      />

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Persistent Header & Utility Bar */}
        <header className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Admin Workspace
              </h1>
              <p className="mt-0.5 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                Last EOD sync: {formatTimestampCompact(lastSyncAt)}{' '}
                <span className="inline-block whitespace-nowrap text-zinc-400 dark:text-zinc-500">
                  · Auto-cron IN 17:30 IST · US 22:00 UTC
                </span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={syncingMode !== null}
                onClick={() => handleSyncPrices(false)}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-950 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-8 sm:min-h-0 sm:flex-initial dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 ${
                    syncingMode === 'sync' ? 'animate-spin' : ''
                  }`}
                />
                <span>{syncingMode === 'sync' ? 'Syncing...' : 'Refresh Prices'}</span>
              </button>

              <button
                type="button"
                disabled={lockingSession}
                onClick={handleLockAdminSession}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200/80 bg-white px-3 text-xs font-medium text-zinc-600 shadow-2xs transition-colors hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-50 sm:h-8 sm:min-h-0 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none dark:hover:border-zinc-700 dark:hover:text-zinc-100"
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>{lockingSession ? 'Locking...' : 'Lock'}</span>
              </button>
            </div>
          </div>

          {/* Dismissible Inline Sync Feedback */}
          {syncMessage ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
            >
              <span>{syncMessage}</span>
              <button
                type="button"
                aria-label="Dismiss sync message"
                onClick={() => setSyncMessage(null)}
                className="rounded p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {syncError ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-rose-200/80 bg-rose-50/70 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
            >
              <span>{syncError}</span>
              <button
                type="button"
                aria-label="Dismiss sync error"
                onClick={() => setSyncError(null)}
                className="rounded p-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </header>

        {/* Four-Tab Navigation Bar (URL-synced) */}
        <div
          role="tablist"
          aria-label="Admin sections"
          className="no-scrollbar mt-5 flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-zinc-200/80 dark:border-zinc-800"
        >
          {ADMIN_TABS.map((tabKey) => {
            const isActive = activeTab === tabKey;
            const label =
              tabKey === 'generate'
                ? 'Generate'
                : tabKey === 'portfolios'
                  ? 'Portfolios'
                  : tabKey === 'submissions'
                    ? 'Submissions'
                    : tabKey === 'approvals'
                      ? 'Approvals'
                      : 'Data & Settings';

            return (
              <button
                key={tabKey}
                id={`admin-tab-${tabKey}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`admin-tabpanel-${tabKey}`}
                onClick={() => setActiveTab(tabKey)}
                className={`relative inline-flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2 text-xs transition-colors sm:min-h-0 sm:py-2.5 ${
                  isActive
                    ? 'border-zinc-950 font-semibold text-zinc-950 dark:border-zinc-100 dark:text-zinc-50'
                    : 'border-transparent font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <span>{label}</span>

                {tabKey === 'generate' && activeJobsCount > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-500/25">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                    {activeJobsCount}
                  </span>
                ) : null}

                {tabKey === 'portfolios' ? (
                  <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    {promptGroups.length}
                  </span>
                ) : null}

                {tabKey === 'submissions' && pendingSubmissionsCount > 0 ? (
                  <span className="rounded-full bg-zinc-950 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white dark:bg-zinc-100 dark:text-zinc-950">
                    {pendingSubmissionsCount}
                  </span>
                ) : null}

                {tabKey === 'approvals' && pendingApprovalsCount > 0 ? (
                  <span className="rounded-full bg-amber-600 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white dark:bg-amber-500 dark:text-zinc-950">
                    {pendingApprovalsCount}
                  </span>
                ) : null}

                {tabKey === 'settings' && unclassifiedCount > 0 ? (
                  <span
                    title={`${unclassifiedCount} unclassified ticker${unclassifiedCount === 1 ? '' : 's'}`}
                    className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    {unclassifiedCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div
          id={`admin-tabpanel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`admin-tab-${activeTab}`}
          className="mt-5"
        >
          {activeTab === 'generate' ? (
            <div className="space-y-5">
              {/* Card 1: New Portfolio */}
              <section
                ref={generatorCardRef}
                className="scroll-mt-20 rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
              >
                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                      New Portfolio
                    </h2>
                    <div
                      role="group"
                      aria-label="Target market"
                      className="inline-flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800/80"
                    >
                      {(
                        [
                          { code: 'IN', label: 'India (NSE)' },
                          { code: 'US', label: 'US (NYSE/NASDAQ)' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.code}
                          type="button"
                          aria-pressed={selectedMarket === m.code}
                          onClick={() => setSelectedMarket(m.code)}
                          className={`min-h-[36px] rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 ${
                            selectedMarket === m.code
                              ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    role="group"
                    aria-label="Creation mode"
                    className="inline-flex w-full items-center rounded-lg bg-zinc-100 p-0.5 sm:w-auto dark:bg-zinc-800/80"
                  >
                    <button
                      type="button"
                      onClick={() => setInputMode('api')}
                      className={`min-h-[40px] flex-1 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 sm:flex-initial ${
                        inputMode === 'api'
                          ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      Generate via AI
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('manual')}
                      className={`min-h-[40px] flex-1 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-0 sm:flex-initial ${
                        inputMode === 'manual'
                          ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      Import JSON
                    </button>
                  </div>
                </div>

                {inputMode === 'api' ? (
                  <form
                    onSubmit={handleGenerateSubmit}
                    className="mt-5 space-y-4"
                  >
                    {activeSubmissionId ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/80 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                        <span>
                          Drafting from submission — will mark as{' '}
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">
                            Used
                          </span>{' '}
                          on lock
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            disabled={
                              updatingSubmissionId === activeSubmissionId
                            }
                            onClick={() =>
                              handleUpdateSubmissionStatus(
                                activeSubmissionId,
                                'used'
                              )
                            }
                            className="font-medium text-zinc-900 underline underline-offset-4 disabled:opacity-50 dark:text-zinc-100"
                          >
                            Mark Used
                          </button>
                          <button
                            type="button"
                            aria-label="Dismiss submission draft banner"
                            onClick={() => setActiveSubmissionId(null)}
                            className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ) : null}

                    <textarea
                      rows={4}
                      value={promptText}
                      onChange={(e) => setPromptText(e.target.value)}
                      placeholder={
                        selectedMarket === 'US'
                          ? 'Select 20 S&P 500 quality growth stocks with strong free cash flow and low leverage.'
                          : 'Find 20 smallcap companies which have low debt, high growth and high profits.'
                      }
                      aria-label="Investment prompt"
                      className="w-full resize-none rounded-lg border border-zinc-200 bg-white p-3.5 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                    />

                    {loadingModels ? (
                      <div
                        aria-label="Loading available models"
                        className="space-y-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="h-8 w-28 animate-pulse rounded-lg border border-zinc-200/80 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800" />
                          <div className="h-8 w-32 animate-pulse rounded-lg border border-zinc-200/80 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800" />
                          <div className="h-8 w-24 animate-pulse rounded-lg border border-zinc-200/80 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800" />
                        </div>
                        <p className="text-xs text-zinc-400 dark:text-zinc-500">
                          Checking configured keys (
                          {configuredProviders
                            .map(formatProviderLabel)
                            .join(', ')}
                          )...
                        </p>
                      </div>
                    ) : configuredProviders.length === 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                        <span>
                          No LLM API keys configured (GEMINI_API_KEY,
                          ANTHROPIC_API_KEY, OPENROUTER_API_KEY, or
                          OPENAI_API_KEY). Configure a key or use Import JSON.
                        </span>
                        <button
                          type="button"
                          disabled={refreshingModels}
                          onClick={handleRefreshModels}
                          className="shrink-0 font-medium text-zinc-900 underline underline-offset-4 disabled:opacity-50 dark:text-zinc-100"
                        >
                          {refreshingModels ? 'Checking...' : 'Recheck keys'}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {availableModels.models.length > 0 ? (
                          <div
                            role="radiogroup"
                            aria-label="Select AI model"
                            className="flex flex-wrap items-center gap-2"
                          >
                            {availableModels.models.map((preset) => {
                              const checked = selectedModels[0] === preset.id;
                              return (
                                <button
                                  key={`${preset.provider}-${preset.id}`}
                                  type="button"
                                  role="radio"
                                  aria-checked={checked}
                                  disabled={loadingMode !== null}
                                  title={`${formatProviderLabel(preset.provider)} · ${preset.apiModel}`}
                                  onClick={() => selectModel(preset.id)}
                                  className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs transition-all disabled:opacity-60 sm:min-h-0 ${
                                    checked
                                      ? 'border-zinc-950 bg-zinc-950 font-medium text-white shadow-2xs dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                                      : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-50'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            {availableModels.providerStatus.map((ps) => (
                              <span
                                key={ps.provider}
                                className={
                                  ps.ok
                                    ? 'text-zinc-500 dark:text-zinc-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                }
                              >
                                {formatProviderLabel(ps.provider)} ·{' '}
                                {ps.ok
                                  ? `OK (${ps.modelCount})`
                                  : `Error: ${ps.error ?? 'Lookup failed'}`}
                              </span>
                            ))}
                            <button
                              type="button"
                              disabled={refreshingModels || loadingMode !== null}
                              onClick={handleRefreshModels}
                              className="inline-flex min-h-[36px] items-center text-zinc-400 underline underline-offset-4 hover:text-zinc-900 disabled:opacity-50 sm:min-h-0 dark:text-zinc-500 dark:hover:text-zinc-100"
                            >
                              {refreshingModels
                                ? 'Checking...'
                                : 'Recheck keys'}
                            </button>
                          </div>

                          <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-zinc-600 select-none sm:min-h-0 sm:gap-1.5 dark:text-zinc-400">
                            <input
                              type="checkbox"
                              checked={webSearchEnabled}
                              disabled={loadingMode !== null}
                              onChange={(e) =>
                                setWebSearchEnabled(e.target.checked)
                              }
                              className="h-4 w-4 rounded border-zinc-300 accent-zinc-950 sm:h-3.5 sm:w-3.5 dark:border-zinc-700 dark:accent-zinc-100"
                            />
                            <span>Web search</span>
                          </label>
                        </div>
                      </div>
                    )}

                    {apiError ? (
                      <p className="text-xs text-rose-700 dark:text-rose-400">
                        {apiError}
                      </p>
                    ) : null}

                    {jobNotice ? (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400">
                        {jobNotice}
                      </p>
                    ) : null}

                    <div className="pt-1">
                      <button
                        type="submit"
                        disabled={
                          enqueuingJob ||
                          loadingModels ||
                          availableModels.models.length === 0
                        }
                        className="min-h-[44px] w-full rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-40 sm:h-9 sm:min-h-0 sm:w-auto dark:bg-zinc-100 dark:text-zinc-950"
                      >
                        {enqueuingJob ? 'Queuing...' : 'Generate Portfolio'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-5 space-y-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        value={manualTitle}
                        onChange={(e) => setManualTitle(e.target.value)}
                        placeholder="Portfolio title (optional)"
                        aria-label="Portfolio title"
                        className="h-11 rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                      />
                      <input
                        type="text"
                        list="admin-existing-models"
                        value={manualModelId}
                        onChange={(e) => setManualModelId(e.target.value)}
                        placeholder="Model name (e.g. gemini-4-neon-high)"
                        aria-label="Model name"
                        className="h-11 rounded-lg border border-zinc-200 bg-white px-3 font-mono text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                      />
                      <datalist id="admin-existing-models">
                        {existingModelIds.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>

                    <textarea
                      rows={2}
                      value={manualPromptText}
                      onChange={(e) => setManualPromptText(e.target.value)}
                      placeholder="Verbatim prompt (optional — defaults to title if omitted)"
                      aria-label="Manual prompt text"
                      className="w-full resize-none rounded-lg border border-zinc-200 bg-white p-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                    />

                    <textarea
                      rows={6}
                      value={manualJsonText}
                      onChange={(e) => setManualJsonText(e.target.value)}
                      placeholder='Paste JSON array or { "title": "...", "holdings": [{ "symbol": "CDSL", "weight_pct": 25, "rationale": "..." }] }'
                      aria-label="Manual JSON holdings"
                      className="w-full resize-none rounded-lg border border-zinc-200 bg-zinc-50/40 p-3 font-mono text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-xs dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:bg-zinc-950 dark:focus:ring-zinc-400/15"
                    />

                    {manualError ? (
                      <p className="text-xs text-rose-700 dark:text-rose-400">
                        {manualError}
                      </p>
                    ) : null}

                    <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                      <button
                        type="button"
                        disabled={loadingMode !== null}
                        onClick={handleManualValidate}
                        className="min-h-[44px] w-full rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-40 sm:h-9 sm:min-h-0 sm:w-auto dark:bg-zinc-100 dark:text-zinc-950"
                      >
                        {loadingMode === 'manual'
                          ? 'Validating...'
                          : 'Validate JSON'}
                      </button>
                      <button
                        type="button"
                        disabled={loadingMode !== null}
                        onClick={() => {
                          setManualJsonText(
                            selectedMarket === 'US'
                              ? SAMPLE_MANUAL_JSON_US
                              : SAMPLE_MANUAL_JSON_IN
                          );
                          setManualError(null);
                        }}
                        className="inline-flex min-h-[40px] items-center justify-center text-xs text-zinc-500 underline underline-offset-4 hover:text-zinc-950 disabled:opacity-50 sm:min-h-0 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Load example
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Card 2: Validation Preview (conditional) */}
              {previews.length > 0 ? (
                <section
                  ref={previewCardRef}
                  className="scroll-mt-20 rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
                      Validation Preview
                    </h2>

                    {previews.length > 1 ? (
                      <div className="inline-flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800/80">
                        {previews.map((item, idx) => (
                          <button
                            key={`${item.model_id}-${idx}`}
                            type="button"
                            onClick={() => {
                              setActivePreviewIdx(idx);
                              setFillError(null);
                              setLockError(null);
                              setAcknowledgedStaleWarning(false);
                            }}
                            className={`rounded-md px-2.5 py-1 text-xs transition-all ${
                              idx === activePreviewIdx
                                ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                            }`}
                          >
                            {availableModels.models.find(
                              (m) => m.id === item.model_id
                            )?.label ?? formatModelLabel(item.model_id)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {activePreview?.status === 'error' ? (
                    <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="min-w-0 flex-1 text-xs text-rose-700 dark:text-rose-400">
                        {activePreview.model_id}: {activePreview.error}
                      </p>
                      {lastPreviewWithWebSearch &&
                      /\b(504|gateway\s*timeout|timed?\s*out|timeout)\b/i.test(
                        activePreview.error
                      ) ? (
                        <button
                          type="button"
                          disabled={enqueuingJob}
                          onClick={() => {
                            setWebSearchEnabled(false);
                            void enqueueGenerationJobs(false, [
                              activePreview.model_id,
                            ]);
                          }}
                          className="min-h-[44px] w-full shrink-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-8 sm:min-h-0 sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:shadow-none dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
                        >
                          {enqueuingJob
                            ? 'Queuing...'
                            : 'Retry without Web Search (High Thinking)'}
                        </button>
                      ) : null}
                    </div>
                  ) : activePreview?.status === 'ok' ? (
                    <div className="mt-4 space-y-4">
                      {activePreview.note ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {activePreview.note}
                        </p>
                      ) : null}

                      <div className="space-y-2">
                        <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
                          {activePreview.preview.title}
                        </p>

                        {/* Sanity Audit Strip */}
                        {(() => {
                          const validCount =
                            activePreview.preview.valid_holdings.length;
                          const denominator = Math.max(
                            activePreview.preview.requested_count || 0,
                            validCount +
                              activePreview.preview.rejected_symbols.length
                          );
                          const isAllMatched =
                            activePreview.preview.rejected_symbols.length ===
                              0 && validCount >= denominator;
                          return (
                            <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums text-zinc-500 sm:flex sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1.5 dark:text-zinc-400">
                              <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
                                <span
                                  aria-hidden="true"
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isAllMatched
                                      ? 'bg-emerald-500'
                                      : 'bg-amber-500'
                                  }`}
                                />
                                <span>
                                  Stocks: {validCount} / {denominator} valid
                                </span>
                              </span>
                              <span>
                                EOD Date:{' '}
                                {formatDisplayDate(
                                  activePreview.preview.t0_price_date
                                )}
                              </span>
                              <span>
                                Weight Sum:{' '}
                                {activePreview.preview.weight_validation.sumPct.toFixed(
                                  2
                                )}
                                %
                              </span>
                              <span>
                                Max Weight:{' '}
                                {activePreview.preview.max_weight_pct.toFixed(2)}
                                %
                              </span>
                            </div>
                          );
                        })()}
                      </div>

                      {/* <80% Soft Survival Warning */}
                      {activePreview.preview.stale_warning ? (
                        <div className="space-y-2.5 rounded-lg border border-amber-200/80 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                          <p className="font-medium">
                            {activePreview.preview.stale_warning}
                          </p>
                          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 select-none sm:min-h-0">
                            <input
                              type="checkbox"
                              checked={acknowledgedStaleWarning}
                              onChange={(e) =>
                                setAcknowledgedStaleWarning(e.target.checked)
                              }
                              className="h-4 w-4 shrink-0 rounded border-amber-400 accent-zinc-950 sm:h-3.5 sm:w-3.5 dark:accent-zinc-100"
                            />
                            <span>
                              I acknowledge that fewer than 80% of stocks
                              survived and want to lock this portfolio anyway.
                            </span>
                          </label>
                        </div>
                      ) : null}

                      {/* Actionable Omitted Tickers Box */}
                      {activePreview.preview.rejected_symbols.length > 0 ? (
                        <div className="space-y-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
                          <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="space-y-0.5">
                              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                Omitted tickers (
                                {activePreview.preview.rejected_symbols.length})
                              </p>
                              <p className="text-zinc-500 dark:text-zinc-400">
                                Remaining valid weights normalized pro-rata to
                                100.00%. Substitute below or lock as-is.
                              </p>
                            </div>

                            <button
                              type="button"
                              disabled={
                                fillingMissingModelId !== null ||
                                verifyingSwapSymbol !== null ||
                                lockingModelId !== null
                              }
                              onClick={() =>
                                handleAskAiFillMissing(activePreview)
                              }
                              className="min-h-[40px] w-full shrink-0 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 sm:h-7 sm:min-h-0 sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:shadow-none dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
                            >
                              {fillingMissingModelId === activePreview.model_id
                                ? 'Filling...'
                                : `Ask AI to Fill Missing (${Math.min(
                                    5,
                                    activePreview.preview.rejected_symbols
                                      .length
                                  )})`}
                            </button>
                          </div>

                          {fillError ? (
                            <p className="text-xs text-rose-700 dark:text-rose-400">
                              {fillError}
                            </p>
                          ) : null}

                          <div className="divide-y divide-zinc-200/60 border-t border-zinc-200/60 dark:divide-zinc-800/80 dark:border-zinc-800/80">
                            {activePreview.preview.rejected_symbols.map((r) => {
                              const swapKey = `${activePreviewIdx}:${r.symbol}`;
                              const swapError = swapErrors[swapKey];
                              const isSwappingThis =
                                verifyingSwapSymbol === r.symbol;
                              return (
                                <div
                                  key={`${r.symbol}-${r.reason}`}
                                  className="space-y-2 py-2.5 first:pt-2.5 last:pb-0"
                                >
                                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="min-w-0 flex-1 text-zinc-600 dark:text-zinc-400">
                                      <span className="font-mono font-medium text-zinc-950 dark:text-zinc-50">
                                        {r.symbol}
                                      </span>{' '}
                                      <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                                        ({r.weight_pct.toFixed(2)}%)
                                      </span>{' '}
                                      — {r.reason}
                                    </p>

                                    <div className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center sm:gap-1.5">
                                      <input
                                        type="text"
                                        value={swapInputs[swapKey] ?? ''}
                                        onChange={(e) =>
                                          setSwapInputs((prev) => ({
                                            ...prev,
                                            [swapKey]:
                                              e.target.value.toUpperCase(),
                                          }))
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            void handleSubstituteTicker(
                                              r.symbol
                                            );
                                          }
                                        }}
                                        placeholder="Swap with ticker..."
                                        aria-label={`Swap ${r.symbol} with ticker`}
                                        disabled={
                                          verifyingSwapSymbol !== null ||
                                          fillingMissingModelId !== null
                                        }
                                        className="h-11 w-full rounded-md border border-zinc-200 bg-white px-2.5 font-mono text-base text-zinc-950 placeholder:font-sans placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none disabled:opacity-50 sm:h-7 sm:w-36 sm:px-2 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                                      />
                                      <button
                                        type="button"
                                        disabled={
                                          verifyingSwapSymbol !== null ||
                                          fillingMissingModelId !== null ||
                                          lockingModelId !== null
                                        }
                                        onClick={() =>
                                          handleSubstituteTicker(r.symbol)
                                        }
                                        className="min-h-[44px] w-full rounded-md bg-zinc-950 px-3 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40 sm:h-7 sm:min-h-0 sm:w-auto sm:px-2.5 dark:bg-zinc-100 dark:text-zinc-950"
                                      >
                                        {isSwappingThis
                                          ? 'Checking...'
                                          : 'Verify & Add'}
                                      </button>
                                    </div>
                                  </div>

                                  {swapError ? (
                                    <p className="text-xs text-rose-700 dark:text-rose-400">
                                      {swapError}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {/* Universe Membership Violation Banner / Roster Notice */}
                      {activePreview.preview.universeCheck?.status ===
                      'failed' ? (
                        <div
                          role="alert"
                          className="rounded-lg border border-rose-200/80 bg-rose-50/70 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200"
                        >
                          <p className="font-medium">
                            Universe Violation:{' '}
                            {
                              activePreview.preview.universeCheck.violations
                                .length
                            }{' '}
                            stock(s) are not in{' '}
                            {activePreview.preview.universeCheck.indexLabel} (
                            {activePreview.preview.universeCheck.violations
                              .map((v) => v.ticker)
                              .join(', ')}
                            ). Locking is blocked.
                          </p>
                        </div>
                      ) : activePreview.preview.universeCheck?.status ===
                        'roster_unavailable' ? (
                        <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                          Index roster for{' '}
                          {activePreview.preview.universeCheck.indexLabel} is
                          not synced yet — membership check skipped.
                        </div>
                      ) : null}

                      <div className="max-h-80 overflow-y-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800">
                        {/* Mobile Compact Preview Rows */}
                        <div className="divide-y divide-zinc-100 md:hidden dark:divide-zinc-800/70">
                          {activePreview.preview.valid_holdings.map((h) => {
                            const isOutOfIndex = Boolean(
                              activePreview.preview.universeCheck?.violations.some(
                                (v) =>
                                  v.ticker.trim().toUpperCase() ===
                                  h.symbol.trim().toUpperCase()
                              )
                            );
                            return (
                              <div
                                key={h.symbol}
                                className="px-3.5 py-2.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex min-w-0 items-center gap-1.5 font-mono font-medium text-zinc-950 dark:text-zinc-50">
                                    <span>{h.yf_ticker}</span>
                                    {isOutOfIndex ? (
                                      <span className="rounded bg-rose-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-500/30">
                                        Out of Index
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                                    {h.weight_pct.toFixed(2)}% ·{' '}
                                    {formatCurrencyAmount(
                                      h.entry_price,
                                      activePreview.preview.currency ??
                                        activePreview.preview.market
                                    )}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-zinc-500 dark:text-zinc-400">
                                  {h.company_name}
                                </p>
                              </div>
                            );
                          })}
                        </div>

                        {/* Desktop Preview Table */}
                        <table className="hidden w-full border-collapse text-xs md:table">
                          <thead className="sticky top-0 border-b border-zinc-200/70 bg-zinc-50/95 text-[11px] uppercase tracking-[0.06em] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-400">
                            <tr>
                              <th className="py-2.5 pr-3 pl-4 text-left font-medium">
                                Ticker
                              </th>
                              <th className="px-3 py-2.5 text-left font-medium">
                                Company
                              </th>
                              <th className="px-3 py-2.5 text-right font-medium">
                                Weight
                              </th>
                              <th className="py-2.5 pr-4 pl-3 text-right font-medium">
                                EOD Close
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {activePreview.preview.valid_holdings.map((h) => {
                              const isOutOfIndex = Boolean(
                                activePreview.preview.universeCheck?.violations.some(
                                  (v) =>
                                    v.ticker.trim().toUpperCase() ===
                                    h.symbol.trim().toUpperCase()
                                )
                              );
                              return (
                                <tr key={h.symbol}>
                                  <td className="py-2.5 pr-3 pl-4 font-mono font-medium text-zinc-950 dark:text-zinc-50">
                                    <span className="inline-flex items-center gap-1.5">
                                      <span>{h.yf_ticker}</span>
                                      {isOutOfIndex ? (
                                        <span className="rounded bg-rose-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-500/30">
                                          Out of Index
                                        </span>
                                      ) : null}
                                    </span>
                                  </td>
                                  <td
                                    title={h.company_name}
                                    className="max-w-[220px] truncate px-3 py-2.5 text-zinc-600 dark:text-zinc-300"
                                  >
                                    {h.company_name}
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                    {h.weight_pct.toFixed(2)}%
                                  </td>
                                  <td className="py-2.5 pr-4 pl-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                    {formatCurrencyAmount(
                                      h.entry_price,
                                      activePreview.preview.currency ??
                                        activePreview.preview.market
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {!activePreview.preview.can_lock ? (
                        <p className="text-xs text-rose-700 dark:text-rose-400">
                          {activePreview.preview.blocking_errors[0]}
                        </p>
                      ) : null}

                      {/* Prompt Group Assignment */}
                      <div className="space-y-2.5 rounded-lg border border-zinc-200/80 bg-zinc-50/60 p-3.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
                        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                          <label
                            htmlFor="lock-prompt-group-select"
                            className="font-medium text-zinc-900 dark:text-zinc-100"
                          >
                            Prompt Group
                          </label>
                          <select
                            id="lock-prompt-group-select"
                            value={lockGroupSelection}
                            onChange={(e) =>
                              setLockGroupSelection(e.target.value)
                            }
                            className="h-10 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:w-80 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-900 dark:focus:ring-zinc-400/15"
                          >
                            <option value="NEW">
                              + Create new prompt group
                            </option>
                            {promptGroups
                              .filter(
                                (g) =>
                                  normalizeMarketCode(g.market) ===
                                  normalizeMarketCode(
                                    activePreview.preview.market
                                  )
                              )
                              .map((g) => (
                                <option key={g.id} value={g.id}>
                                  {g.display_title} ({g.portfolio_count})
                                  {g.visibility === 'hidden' ? ' [Hidden]' : ''}
                                </option>
                              ))}
                          </select>
                        </div>

                        {lockGroupSelection === 'NEW' ? (
                          <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-4">
                            <input
                              type="text"
                              value={lockNewGroupTitle}
                              onChange={(e) =>
                                setLockNewGroupTitle(e.target.value)
                              }
                              placeholder="Group display title"
                              aria-label="New group display title"
                              className="h-10 rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:outline-none sm:col-span-4 sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                            />
                            <select
                              value={lockNewGroupUniverse}
                              onChange={(e) =>
                                setLockNewGroupUniverse(e.target.value)
                              }
                              aria-label="New group universe"
                              className="h-10 rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:col-span-2 sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-900 dark:focus:ring-zinc-400/15"
                            >
                              <option value="">No universe label</option>
                              {(
                                activePreview.preview.market === 'US'
                                  ? getMarketConfig('US').universes
                                  : CANONICAL_UNIVERSE_LABELS.filter((u) =>
                                      getMarketConfig('IN').universes.includes(u)
                                    )
                              ).map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                            <select
                              value={lockNewGroupPolarity}
                              onChange={(e) =>
                                setLockNewGroupPolarity(
                                  e.target.value as PromptGroupPolarity
                                )
                              }
                              aria-label="New group polarity"
                              className="h-10 rounded-md border border-zinc-200 bg-white px-2.5 text-base text-zinc-950 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-900 dark:focus:ring-zinc-400/15"
                            >
                              <option value="long">Long</option>
                              <option value="bearish_watchlist">
                                Bearish Watchlist
                              </option>
                            </select>
                            <div
                              role="group"
                              aria-label="New group initial visibility"
                              className="inline-flex h-10 items-center rounded-md bg-zinc-200/70 p-0.5 sm:h-8 dark:bg-zinc-800"
                            >
                              <button
                                type="button"
                                aria-pressed={
                                  lockNewGroupVisibility === 'hidden'
                                }
                                onClick={() =>
                                  setLockNewGroupVisibility('hidden')
                                }
                                className={`h-full flex-1 rounded px-2 text-xs transition-all ${
                                  lockNewGroupVisibility === 'hidden'
                                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                                }`}
                              >
                                Hidden
                              </button>
                              <button
                                type="button"
                                aria-pressed={
                                  lockNewGroupVisibility === 'public'
                                }
                                onClick={() =>
                                  setLockNewGroupVisibility('public')
                                }
                                className={`h-full flex-1 rounded px-2 text-xs transition-all ${
                                  lockNewGroupVisibility === 'public'
                                    ? 'bg-white font-medium text-zinc-950 shadow-2xs dark:bg-zinc-900 dark:text-zinc-50'
                                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                                }`}
                              >
                                Public
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>

                      {lockError ? (
                        <p className="text-xs text-rose-700 dark:text-rose-400">
                          {lockError}
                        </p>
                      ) : null}

                      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:gap-4">
                        <button
                          type="button"
                          title={
                            activePreview.preview.universeCheck?.status ===
                            'failed'
                              ? `Locking blocked: ${activePreview.preview.universeCheck.violations.length} out-of-index ticker(s) for ${activePreview.preview.universeCheck.indexLabel}`
                              : !activePreview.preview.can_lock
                                ? activePreview.preview.blocking_errors[0]
                                : undefined
                          }
                          disabled={
                            !activePreview.preview.can_lock ||
                            activePreview.preview.universeCheck?.status ===
                              'failed' ||
                            lockingModelId !== null ||
                            verifyingSwapSymbol !== null ||
                            fillingMissingModelId !== null ||
                            (Boolean(activePreview.preview.stale_warning) &&
                              !acknowledgedStaleWarning)
                          }
                          onClick={() => handleLockPortfolio(activePreview)}
                          className="min-h-[44px] w-full rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-40 sm:h-9 sm:min-h-0 sm:w-auto dark:bg-zinc-100 dark:text-zinc-950"
                        >
                          {lockingModelId === activePreview.model_id
                            ? 'Locking...'
                            : 'Lock Portfolio'}
                        </button>
                        <button
                          type="button"
                          disabled={
                            lockingModelId !== null ||
                            verifyingSwapSymbol !== null ||
                            fillingMissingModelId !== null
                          }
                          onClick={() => {
                            setPreviews([]);
                            setActiveJobId(null);
                            setLockError(null);
                            setSwapInputs({});
                            setSwapErrors({});
                            setFillError(null);
                            setAcknowledgedStaleWarning(false);
                          }}
                          className="inline-flex min-h-[44px] w-full items-center justify-center text-xs text-zinc-500 hover:text-zinc-950 disabled:opacity-40 sm:min-h-0 sm:w-auto dark:text-zinc-400 dark:hover:text-zinc-100"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Card 3: Active & Recent Jobs */}
              <AdminJobsPanel
                jobs={jobs}
                jobsError={jobsError}
                refreshingJobs={refreshingJobs}
                jobActionId={jobActionId}
                clearingFinishedJobs={clearingFinishedJobs}
                nowTickMs={nowTickMs}
                onRefresh={handleRefreshJobs}
                onCancelJob={handleCancelJob}
                onRetryJob={handleRetryJob}
                onDeleteJob={handleDeleteJob}
                onClearFinished={handleClearFinishedJobs}
                onOpenPreview={handleLoadJobPreview}
              />
            </div>
          ) : null}

          {activeTab === 'portfolios' ? (
            <AdminPortfoliosTree
              promptGroups={promptGroups}
              portfolios={portfolios}
              togglingGroupVisibilityId={togglingGroupVisibilityId}
              togglingPortfolioVisibilityId={togglingPortfolioVisibilityId}
              savingGroupId={savingGroupId}
              reassigningPortfolioId={reassigningPortfolioId}
              savingRenameSlug={savingRenameSlug}
              deletingSlug={deletingSlug}
              groupManageError={groupManageError}
              visibilityNotice={visibilityNotice}
              renameError={renameError}
              deleteError={deleteError}
              onClearErrors={() => {
                setGroupManageError(null);
                setRenameError(null);
                setDeleteError(null);
              }}
              onToggleGroupVisibility={handleToggleGroupVisibility}
              onSaveGroupEdit={handleSaveGroupEdit}
              onTogglePortfolioVisibility={handleTogglePortfolioVisibility}
              onReassignPortfolioGroup={handleReassignPortfolioGroup}
              onRenamePortfolio={handleRenamePortfolio}
              onDeletePortfolio={handleDeletePortfolio}
            />
          ) : null}

          {activeTab === 'submissions' ? (
            <AdminSubmissionsPanel
              submissions={submissions}
              pendingCount={pendingSubmissionsCount}
              loading={loadingSubmissions}
              updatingId={updatingSubmissionId}
              deletingId={deletingSubmissionId}
              error={submissionError}
              onRefresh={handleRefreshSubmissions}
              onUseInGenerator={handleLoadSubmission}
              onUpdateStatus={handleUpdateSubmissionStatus}
              onDelete={handleDeleteSubmission}
            />
          ) : null}

          {activeTab === 'approvals' ? (
            <AdminApprovalsPanel
              approvals={approvals}
              pendingCount={pendingApprovalsCount}
              loading={loadingApprovals}
              error={approvalsError}
              onRefresh={handleRefreshApprovals}
              onModerate={handleModerateApproval}
            />
          ) : null}

          {activeTab === 'settings' ? (
            <AdminSettingsPanel
              lastSyncAt={lastSyncAt}
              syncingMode={syncingMode}
              onSyncPrices={handleSyncPrices}
              metadataSummary={metadataSummary}
              onMetadataSummaryChange={setMetadataSummary}
              configuredProviders={configuredProviders}
              availableModels={availableModels}
              loadingModels={loadingModels}
              refreshingModels={refreshingModels}
              onRecheckKeys={handleRefreshModels}
              onUnauthorized={handleUnauthorizedResponse}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
