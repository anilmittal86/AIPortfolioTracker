import type { BillingSource, GenerationJobStatus } from '@/db/schema';
import type { MarketCode } from '@/lib/markets/registry';
import type { PortfolioValidationPreview } from '@/lib/portfolios/preview-helpers';

export const ACTIVE_JOB_STATUSES: readonly GenerationJobStatus[] = [
  'queued',
  'running_llm',
  'repairing_json',
  'validating_market',
];

export interface GenerationJobItem {
  id: string;
  submission_id: string | null;
  prompt_group_id: string | null;
  owner_user_id: string | null;
  billing_source: BillingSource;
  market: MarketCode;
  prompt_text: string;
  model_id: string;
  provider: string;
  api_model: string;
  web_search_enabled: boolean;
  actual_web_search_used: boolean | null;
  status: GenerationJobStatus;
  cancel_requested: boolean;
  progress_stage: string | null;
  attempt_count: number;
  started_at: string | null;
  heartbeat_at: string | null;
  completed_at: string | null;
  ttft_ms: number | null;
  elapsed_ms: number | null;
  thought_chunks_count: number;
  output_chars: number;
  search_queries_count: number;
  search_queries: string[];
  methodology_notes?: string[] | null;
  has_reasoning_trace?: boolean;
  reasoning_type?: 'raw' | 'summary' | null;
  cited_sources_count?: number;
  finish_reason: string | null;
  has_raw_llm_output: boolean;
  preview_json: PortfolioValidationPreview | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export function isActiveJobStatus(status: GenerationJobStatus): boolean {
  return ACTIVE_JOB_STATUSES.includes(status);
}
