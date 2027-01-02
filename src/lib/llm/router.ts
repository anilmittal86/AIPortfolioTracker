import Anthropic from '@anthropic-ai/sdk';
import {
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentConfig,
} from '@google/genai';
import OpenAI from 'openai';
import { z } from 'zod';
import type {
  CitedSourceItem,
  ExcludedCandidateItem,
  ReasoningType,
} from '@/db/schema';
import {
  extractAnthropicCitations,
  extractGoogleGroundingSources,
  extractOpenRouterAnnotations,
  normalizeCitedSources,
  parseOpenRouterReasoningDetails,
  sanitizeExcludedCandidates,
  sanitizeHoldingSourceUrls,
  sanitizeLimitations,
  sanitizeMethodologyNotes,
  sanitizeWeightRationale,
  type OpenRouterAnnotationLike,
  type OpenRouterReasoningDetailLike,
} from '@/lib/llm/dossier';
import {
  MODEL_PRESETS,
  type LlmProvider,
  type ModelPreset,
} from '@/lib/llm/models';
import {
  getMarketConfig,
  normalizeMarketCode,
  type MarketCode,
} from '@/lib/markets/registry';

export { MODEL_PRESETS, type LlmProvider, type ModelPreset };

export const llmHoldingSchema = z.object({
  symbol: z.string().trim().min(1).max(30),
  weight_pct: z.coerce.number().positive().max(100),
  rationale: z.string().trim().min(1).max(500),
  weight_rationale: z
    .unknown()
    .optional()
    .transform((v): string | null | undefined => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      return sanitizeWeightRationale(v) ?? null;
    }),
  source_urls: z
    .unknown()
    .optional()
    .transform((v) =>
      Array.isArray(v)
        ? v.filter((item): item is string => typeof item === 'string')
        : undefined
    ),
});

export const llmPortfolioSchema = z.object({
  title: z.string().trim().min(1).max(140),
  methodology_notes: z
    .unknown()
    .optional()
    .transform((v) => sanitizeMethodologyNotes(v)),
  excluded_candidates: z
    .unknown()
    .optional()
    .transform((v) => sanitizeExcludedCandidates(v)),
  limitations: z
    .unknown()
    .optional()
    .transform((v) => sanitizeLimitations(v)),
  holdings: z.array(llmHoldingSchema).min(1).max(250),
});

export const llmReplacementHoldingsSchema = z.object({
  holdings: z.array(llmHoldingSchema).min(1).max(5),
});

export type LlmHoldingOutput = z.infer<typeof llmHoldingSchema>;
export type LlmPortfolioOutput = z.infer<typeof llmPortfolioSchema>;

export const LLM_REQUEST_TIMEOUT_MS = 210_000;
export const LLM_REPLACEMENT_TIMEOUT_MS = 120_000;
export const LLM_REPAIR_TIMEOUT_MS = 35_000;
export const LLM_WORKER_HARD_TIMEOUT_MS = 720_000; // 12 minutes
export const LLM_WORKER_IDLE_TIMEOUT_MS = 180_000; // 3 minutes without chunks
export const LLM_WORKER_REPAIR_TIMEOUT_MS = 45_000;
export const LLM_OUTPUT_MAX_TOKENS = 16384;
export const LLM_ANTHROPIC_MAX_TOKENS = 32768;
export const LLM_OPENAI_MAX_OUTPUT_TOKENS = 32768;
export const LLM_GOOGLE_MAX_OUTPUT_TOKENS = 32768;
export const LLM_ANTHROPIC_PAUSE_TURN_MAX = 3;

export const LLM_GATEWAY_TIMEOUT_MESSAGE =
  'Google API returned 504 Gateway Timeout while running High Thinking + Web Search. Retry once, disable Web Search (keeps High Thinking), or try Gemini 4 Neon.';

export const LLM_LOCAL_TIMEOUT_MESSAGE =
  'Request timed out after 210s waiting for provider response.';

export const LLM_TIMEOUT_ERROR_MESSAGE = LLM_LOCAL_TIMEOUT_MESSAGE;

export function formatElapsedTimeoutMessage(elapsedMs: number): string {
  const secs = Math.max(1, Math.round(elapsedMs / 1000));
  return `Request timed out after ${secs}s waiting for provider response.`;
}

export class LlmGatewayTimeoutError extends Error {
  readonly kind = 'gateway_timeout' as const;
  readonly status = 504 as const;
  constructor(message: string = LLM_GATEWAY_TIMEOUT_MESSAGE) {
    super(message);
    this.name = 'LlmGatewayTimeoutError';
  }
}

export class LlmTimeoutError extends Error {
  readonly kind = 'timeout' as const;
  constructor(message: string = LLM_LOCAL_TIMEOUT_MESSAGE) {
    super(message);
    this.name = 'LlmTimeoutError';
  }
}

export class LlmTruncatedError extends Error {
  readonly kind = 'max_tokens' as const;
  readonly finishReason = 'MAX_TOKENS' as const;
  constructor(
    message: string = 'Model response truncated at max output tokens (finishReason: MAX_TOKENS). Try requesting fewer stocks, disabling Web Search, or selecting a faster model.'
  ) {
    super(message);
    this.name = 'LlmTruncatedError';
  }
}

export interface ProviderMetadata {
  finishReason?: string;
  truncated?: boolean;
  actualWebSearchUsed?: boolean;
}

export type ProviderTelemetryEvent =
  | { type: 'chunk'; isThought: boolean; textChars: number }
  | { type: 'search_query'; query: string }
  | {
      type: 'meta';
      finishReason?: string;
      truncated?: boolean;
      actualWebSearchUsed?: boolean;
    };

export interface AllowedUniversePromptInput {
  indexKey: string;
  indexLabel: string;
  symbols: string[];
  updatedAt?: string | Date | null;
}

export interface LlmGenerationRequest {
  promptText: string;
  modelId: string;
  market?: MarketCode;
  provider?: LlmProvider;
  apiModel?: string;
  webSearchEnabled?: boolean;
  allowedUniverse?: AllowedUniversePromptInput | null;
  maxRetries?: number;
  signal?: AbortSignal;
  onStage?: (stage: 'llm_generating' | 'llm_repair', message: string) => void;
}

export interface LlmGenerationResult {
  title: string;
  methodology_notes?: string[];
  excluded_candidates?: ExcludedCandidateItem[];
  limitations?: string[];
  holdings: LlmHoldingOutput[];
  modelId: string;
  modelProvider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  generationMode: 'api_web_search';
  conciseRationaleEnforced: boolean;
  attempts: number;
  note?: string;
  reasoningTrace?: string | null;
  reasoningType?: ReasoningType | null;
  citedSources?: CitedSourceItem[];
  searchQueries?: string[];
}

export interface LlmReplacementRequest {
  promptText: string;
  modelId: string;
  market?: MarketCode;
  provider?: LlmProvider;
  apiModel?: string;
  webSearchEnabled?: boolean;
  missingCount: number;
  excludeSymbols: string[];
  maxRetries?: number;
}

export interface LlmReplacementResult {
  holdings: LlmHoldingOutput[];
  modelId: string;
  modelProvider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  attempts: number;
  note?: string;
}

export interface ProviderCallInput {
  provider: LlmProvider;
  apiModel: string;
  systemPrompt: string;
  userPrompt: string;
  webSearchEnabled: boolean;
  apiKeyOverride?: string;
  disableThinking?: boolean;
  includeThoughts?: boolean;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
  onMetadata?: (meta: ProviderMetadata) => void;
  onTelemetry?: (event: ProviderTelemetryEvent) => void;
}

export interface ProviderCallOutput {
  text: string;
  finishReason?: string;
  truncated?: boolean;
  actualWebSearchUsed?: boolean;
  searchQueries?: string[];
  reasoningTrace?: string | null;
  reasoningType?: ReasoningType | null;
  citedSources?: CitedSourceItem[];
}

export type ProviderCaller = (
  input: ProviderCallInput
) => Promise<string | ProviderCallOutput>;

export function detectRequestedStockCount(promptText: string): number | null {
  const primary = promptText.match(
    /(?<!nifty\s)(?<!bse\s)(?<!sensex\s)\b(\d{1,3})(?!\s*%)(?!\s*-?\s*(?:year|yr|month|mo|day|week|wk)s?\b)(?:\s+[\w&.,/%<>=-]+){0,6}?\s+(?:companies|stocks|equities|tickers|holdings|names|picks)\b/i
  );
  if (primary) {
    const n = Number(primary[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 250) return n;
  }
  const fallback = promptText.match(
    /\b(?:find|select|pick|choose|give|list|build(?:\s+a)?(?:\s+portfolio\s+of)?)\s+(?:the\s+)?(?:top\s+|at\s+least\s+|up\s+to\s+|around\s+|about\s+)?(\d{1,3})(?!\s*%)\b/i
  );
  if (fallback) {
    const n = Number(fallback[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 250) return n;
  }
  return null;
}

export function getMaxRationaleWords(
  requestedCount: number | null,
  actualCount?: number
): number {
  void requestedCount;
  void actualCount;
  return 22;
}

export function resolveModelAndProvider(
  modelId: string,
  explicitProvider?: LlmProvider,
  explicitApiModel?: string
): { provider: LlmProvider; apiModel: string } {
  if (explicitProvider && explicitApiModel) {
    return { provider: explicitProvider, apiModel: explicitApiModel };
  }
  const preset = MODEL_PRESETS.find((m) => m.id === modelId);
  if (preset) {
    let apiModel = preset.apiModel;
    if (preset.id === 'gemini-2.5-pro' && process.env.GEMINI_MODEL_ID?.trim()) {
      apiModel = process.env.GEMINI_MODEL_ID.trim();
    }
    if (
      preset.id === 'claude-sonnet-4-5-20250929' &&
      process.env.ANTHROPIC_MODEL_ID?.trim()
    ) {
      apiModel = process.env.ANTHROPIC_MODEL_ID.trim();
    }
    return {
      provider: explicitProvider ?? preset.provider,
      apiModel,
    };
  }

  if (explicitProvider) {
    return { provider: explicitProvider, apiModel: modelId };
  }
  if (
    !explicitProvider &&
    modelId.toLowerCase().startsWith('google/gemini-') &&
    process.env.GEMINI_API_KEY?.trim()
  ) {
    return {
      provider: 'google',
      apiModel: modelId.slice('google/'.length),
    };
  }
  if (modelId.includes('/')) {
    return { provider: 'openrouter', apiModel: modelId };
  }
  if (modelId.startsWith('claude')) {
    return { provider: 'anthropic', apiModel: modelId };
  }
  if (modelId.startsWith('gemini')) {
    return { provider: 'google', apiModel: modelId };
  }
  return { provider: 'openai', apiModel: modelId };
}

export function getCurrentDateIsoForMarket(
  market: MarketCode = 'IN',
  now: Date = new Date()
): string {
  return now.toLocaleDateString('en-CA', {
    timeZone: getMarketConfig(market).timezone,
  });
}

export function getCurrentIstDateIso(): string {
  return getCurrentDateIsoForMarket('IN');
}

export function buildActiveListingGuardrail(
  todayLocal: string = getCurrentIstDateIso(),
  webSearchEnabled = true,
  market: MarketCode = 'IN'
): string {
  const isUs = market === 'US';
  const lines = [
    isUs
      ? `Today is ${todayLocal}. Every selected ticker MUST be actively trading on NYSE or NASDAQ as of today. Strictly exclude known delisted, suspended, acquired/merged, OTC, ADR-only confusion, or old pre-rename tickers.`
      : `Today is ${todayLocal}. Every selected ticker MUST be actively trading on NSE as of today. Strictly exclude known delisted, suspended, merged/amalgamated, or old pre-rename tickers.`,
  ];
  if (webSearchEnabled) {
    lines.push(
      isUs
        ? 'Web search is ENABLED and REQUIRED: you MUST run 2–4 broad live web searches first to gather current US market data, recent momentum/earnings/fundamental leaders, and index context as of today before selecting stocks. Do NOT rely solely on training memory. Do NOT run individual per-ticker listing lookup searches (our backend verifies active NYSE/NASDAQ tickers directly).'
        : 'Web search is ENABLED and REQUIRED: you MUST run 2–4 broad live web searches first to gather current market data, recent momentum/earnings/fundamental leaders, and index context as of today before selecting stocks. Do NOT rely solely on training memory. Do NOT run individual per-ticker listing lookup searches (our backend verifies active NSE tickers directly).'
    );
  }
  return lines.join('\n');
}

export function buildAllowedUniversePromptBlock(
  allowedUniverse?: AllowedUniversePromptInput | null
): string | null {
  if (
    !allowedUniverse ||
    !Array.isArray(allowedUniverse.symbols) ||
    allowedUniverse.symbols.length === 0
  ) {
    return null;
  }
  const symbolsText = allowedUniverse.symbols.join(', ');
  return [
    `AUTHORITATIVE INDEX UNIVERSE: ${allowedUniverse.indexLabel} (${allowedUniverse.symbols.length} verified constituents)`,
    symbolsText,
    '1. Every ticker in `holdings` MUST match a symbol verbatim from the list above. Do NOT select stocks outside this list.',
    '2. This list is already verified against official index records—do NOT waste web searches looking up index constituent CSVs or membership rosters; use web search strictly for company fundamentals, earnings, valuation, and qualitative checks.',
  ].join('\n');
}

export function buildSystemPrompt(
  maxRationaleWords: number,
  todayLocal?: string,
  webSearchEnabled = true,
  market: MarketCode = 'IN',
  allowedUniverse?: AllowedUniversePromptInput | null
): string {
  const isUs = market === 'US';
  const effectiveDate = todayLocal ?? getCurrentDateIsoForMarket(market);
  const rationaleRule = [
    `Keep every holding rationale strictly concise (15–${maxRationaleWords} words, <= ${maxRationaleWords} words maximum) to prevent output truncation. State ONLY the business moat, fundamental/momentum metrics, or catalyst explaining why the stock was selected. Do NOT mention portfolio weight, position size, tier, or caps in rationale.`,
    'Optional holding field "weight_rationale" (<= 12 words): state ONLY why this stock received its specific weight tier relative to other holdings, without repeating facts already stated in rationale. Top/maximum weight tier stocks: explain why it earned the highest allocation (e.g., "Top 8% tier: #1 Next 50 scale and monopoly order book" or "Hit 8% single-stock cap; highest-conviction Nifty 50 candidate") — do NOT claim risk, valuation, or cyclicality "limited", "capped", or "restrained" sizing on a max-weight stock unless specifically noting it hit the hard single-stock cap. Mid/lower weight tier stocks: explain the specific trade-off or constraint that scaled it below top-tier picks (e.g., "5% tier: capital-goods sector cap and cyclicality" or "Trimmed to 5% on rich valuation vs. core holdings"). Omit or return null if equal-weighted.',
    'Optional holding field "source_urls" (0–2 items): ONLY include exact URLs returned by web search that directly support this stock; return [] if selected from background knowledge. Do NOT include index-constituent CSVs, ticker directories, or plain index-membership rosters (e.g., NSE `ind_*list.csv` files) in `holdings[].source_urls`. Attach a URL to a holding ONLY when that source contains stock-specific financial metrics, performance data, or fundamental analysis supporting the pick; otherwise return `[]`.',
    'Optional top-level "excluded_candidates" (3–5 items of { "symbol": "TICKER", "reason": "<= 15 words" }): notable stocks considered and dropped or swapped out (volatility, drawdown, sector cap, index ineligibility).',
    'Optional top-level "limitations" (1–3 bullets, <= 20 words each): candid disclosure of unverified assumptions, skipped screens, or search-cap limits.',
  ].join('\n');

  const schemaLine =
    '{ "title": "Short descriptive portfolio title", "methodology_notes": ["3-5 concise bullets covering screening criteria, valuation/leverage filters, and sector/cap balance"], "excluded_candidates": [{ "symbol": "TICKER", "reason": "Why dropped (<= 15 words)" }], "limitations": ["1-3 candid data or verification limits (<= 20 words each)"], "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise selection thesis (15-22 words)", "weight_rationale": "Optional sizing/cap reason (<= 12 words)", "source_urls": ["https://exact-search-url-if-any"] }] }';

  const outputInstruction = webSearchEnabled
    ? [
        'First write 2–3 concise bullet points summarizing what you found from your live web searches (dates, sectors, and leaders).',
        'Then output a single fenced ```json code block matching this exact schema:',
        schemaLine,
      ]
    : [
        'Return ONLY raw JSON matching this exact schema (no markdown commentary outside JSON):',
        schemaLine,
      ];

  const universeBlock = buildAllowedUniversePromptBlock(allowedUniverse);

  return [
    isUs
      ? 'You are a US equity portfolio research assistant.'
      : 'You are an Indian equity portfolio research assistant.',
    buildActiveListingGuardrail(effectiveDate, webSearchEnabled, market),
    isUs
      ? 'Select NYSE/NASDAQ-listed US equities only (use exact bare Yahoo Finance ticker symbols such as AAPL, MSFT, NVDA, and hyphenated share classes like BRK-B or BF-B; NEVER append .NS or .US suffixes).'
      : 'Select NSE-listed Indian equities only (use exact NSE ticker symbols such as RELIANCE, TCS, CDSL without .NS suffixes).',
    ...(universeBlock ? [universeBlock] : []),
    'Portfolio weights (weight_pct) must be positive numbers summing to exactly 100.00.',
    rationaleRule,
    ...outputInstruction,
  ].join('\n');
}

export function buildJsonRepairSystemPrompt(maxRationaleWords: number): string {
  return [
    'You are a strict JSON repair formatter.',
    'Do NOT perform web searches or add extra explanation.',
    `Keep every holding rationale strictly concise (<= ${maxRationaleWords} words maximum).`,
    'Preserve optional fields ("weight_rationale", "source_urls", "excluded_candidates", "limitations") when present in the malformed input, keeping sizing/weight details in weight_rationale and business/catalyst thesis in rationale.',
    'Return ONLY raw JSON matching this exact schema:',
    '{ "title": "Short descriptive portfolio title", "methodology_notes": ["Optional 3-5 concise construction bullets"], "excluded_candidates": [{ "symbol": "TICKER", "reason": "Optional <= 15 words" }], "limitations": ["Optional 1-3 bullets <= 20 words"], "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis", "weight_rationale": "Optional <= 12 words", "source_urls": [] }] }',
  ].join('\n');
}

export function buildJsonRepairUserPrompt(
  originalPrompt: string,
  malformedOutput: string,
  validationError: string
): string {
  return [
    `Original Investment Prompt: ${originalPrompt.trim()}`,
    `JSON/Schema Validation Error: ${validationError}`,
    'Malformed Output to Repair:',
    malformedOutput.slice(0, 48_000),
    'Fix formatting/quoting/schema errors cleanly and return ONLY valid raw JSON with uppercase NSE ticker symbols (no .NS suffix) and positive weights summing to 100.00.',
  ].join('\n\n');
}

export function stripTrailingJsonCommas(jsonText: string): string {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
      if (jsonText[j] === '}' || jsonText[j] === ']') {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function extractJsonObjectText(rawText: string): string {
  const fencedMatches = Array.from(
    rawText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)
  );
  const candidate =
    fencedMatches.length > 0
      ? fencedMatches[fencedMatches.length - 1][1].trim()
      : rawText.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Response does not contain a JSON object.');
  }
  return stripTrailingJsonCommas(candidate.slice(start, end + 1));
}

export function enforceWordLimit(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}...`;
}

function normalizeForDuplicateCheck(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function parseAndValidateLlmJson(
  rawText: string,
  maxRationaleWords = 22,
  allowedSources?: ReadonlyArray<{
    url: string;
    title?: string | null;
    excerpt?: string | null;
    snippet?: string | null;
  }> | null
): LlmPortfolioOutput {
  const jsonText = extractJsonObjectText(rawText);
  const parsedJson: unknown = JSON.parse(jsonText);
  const validated = llmPortfolioSchema.parse(parsedJson);

  const rawObj =
    parsedJson && typeof parsedJson === 'object'
      ? (parsedJson as {
          excluded_candidates?: unknown;
          limitations?: unknown;
          holdings?: Array<{ source_urls?: unknown; weight_rationale?: unknown }>;
        })
      : {};

  const normalizedHoldings = validated.holdings.map((h, idx) => {
    const symbol = h.symbol.trim().toUpperCase().replace(/\.NS$/i, '');
    const rawSourceUrls = rawObj.holdings?.[idx]?.source_urls ?? h.source_urls;
    const groundedUrls =
      allowedSources !== undefined
        ? sanitizeHoldingSourceUrls(rawSourceUrls, allowedSources)
        : sanitizeHoldingSourceUrls(rawSourceUrls);

    const finalRationale = enforceWordLimit(h.rationale, maxRationaleWords);
    const hasExplicitWeightRationale =
      rawObj.holdings?.[idx] !== undefined &&
      Object.prototype.hasOwnProperty.call(
        rawObj.holdings[idx],
        'weight_rationale'
      );
    const sanitizedWeight = sanitizeWeightRationale(h.weight_rationale);
    const normRationale = normalizeForDuplicateCheck(h.rationale);
    const normFinalRationale = normalizeForDuplicateCheck(finalRationale);
    const normWeight = sanitizedWeight
      ? normalizeForDuplicateCheck(sanitizedWeight)
      : '';
    const isDuplicate =
      Boolean(normWeight) &&
      (normWeight === normRationale || normWeight === normFinalRationale);

    const weightField: { weight_rationale?: string | null } =
      hasExplicitWeightRationale
        ? {
            weight_rationale:
              !sanitizedWeight || isDuplicate ? null : sanitizedWeight,
          }
        : sanitizedWeight && !isDuplicate
          ? { weight_rationale: sanitizedWeight }
          : {};

    return {
      symbol,
      weight_pct: Number(h.weight_pct),
      rationale: finalRationale,
      ...weightField,
      source_urls: groundedUrls,
    };
  });

  const selectedSymbols = new Set(normalizedHoldings.map((h) => h.symbol));
  const excludedCandidates = sanitizeExcludedCandidates(
    rawObj.excluded_candidates ?? validated.excluded_candidates,
    selectedSymbols
  );
  const limitations = sanitizeLimitations(
    rawObj.limitations ?? validated.limitations
  );

  return {
    title: validated.title.trim(),
    ...(validated.methodology_notes
      ? { methodology_notes: validated.methodology_notes }
      : {}),
    ...(excludedCandidates ? { excluded_candidates: excludedCandidates } : {}),
    ...(limitations ? { limitations } : {}),
    holdings: normalizedHoldings,
  };
}

export interface GoogleStreamChunkLike {
  text?: string;
  candidates?: Array<{
    finishReason?: unknown;
    groundingMetadata?: {
      webSearchQueries?: string[];
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string; domain?: string };
      }>;
      searchEntryPoint?: unknown;
    };
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}

export function extractGoogleChunkText(chunk: GoogleStreamChunkLike): string {
  const parts = chunk.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    let out = '';
    for (const part of parts) {
      if (part.thought) continue;
      if (typeof part.text === 'string') {
        out += part.text;
      }
    }
    return out;
  }
  return chunk.text ?? '';
}

export function isGemini3Or4Model(apiModel: string): boolean {
  return /^gemini-[34]/i.test(apiModel.trim());
}

export function isGemini25Model(apiModel: string): boolean {
  return /^gemini-2\.5/i.test(apiModel.trim());
}

export function isAnthropicAdaptiveThinkingModel(apiModel: string): boolean {
  return /claude-(?:opus-4[-.]6|sonnet-4[-.]6|fable-5|opus-5|sonnet-5)/i.test(
    apiModel.trim()
  );
}

export function isOpenAiReasoningModel(apiModel: string): boolean {
  return /^(?:o[134](?:\b|-)|gpt-5(?:\b|-))/i.test(apiModel.trim());
}

export function isOfficialOpenAiBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl || !baseUrl.trim()) return true;
  try {
    const host = new URL(baseUrl.trim()).hostname.toLowerCase();
    return host === 'api.openai.com';
  } catch {
    return false;
  }
}

function composeAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal
    ? AbortSignal.any([timeoutSignal, externalSignal])
    : timeoutSignal;
}

export function buildGoogleGenerateConfig(
  input: ProviderCallInput,
  includeThinkingConfig = true
): GenerateContentConfig {
  const timeoutMs = input.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;
  const isV34 = isGemini3Or4Model(input.apiModel);
  const isV25 = isGemini25Model(input.apiModel);
  const includeThoughts = input.includeThoughts ?? !input.disableThinking;

  let thinkingConfig: GenerateContentConfig['thinkingConfig'];
  if (includeThinkingConfig && !input.disableThinking) {
    if (isV34) {
      thinkingConfig = {
        thinkingLevel: ThinkingLevel.HIGH,
        includeThoughts,
      };
    } else if (isV25) {
      thinkingConfig = {
        includeThoughts,
      };
    }
  }

  return {
    systemInstruction: input.systemPrompt,
    ...(isV34 ? {} : { temperature: 0.1 }),
    maxOutputTokens: LLM_GOOGLE_MAX_OUTPUT_TOKENS,
    abortSignal: composeAbortSignal(timeoutMs, input.signal),
    ...(thinkingConfig ? { thinkingConfig } : {}),
    ...(input.webSearchEnabled
      ? { tools: [{ googleSearch: {} }] }
      : { responseMimeType: 'application/json' }),
  };
}

function createIdleWatchdog(
  idleTimeoutMs: number | undefined,
  onIdle: () => void
): { reset: () => void; clear: () => void } {
  if (!idleTimeoutMs || idleTimeoutMs <= 0) {
    return { reset: () => {}, clear: () => {} };
  }
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(
    onIdle,
    idleTimeoutMs
  );
  return {
    reset: () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onIdle, idleTimeoutMs);
    },
    clear: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

function createStreamAbortController(
  externalSignal?: AbortSignal
): {
  controller: AbortController;
  cleanup: () => void;
  markIdleTimedOut: () => void;
  didIdleTimeout: () => boolean;
} {
  const controller = new AbortController();
  let idleTimedOut = false;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    controller,
    cleanup: () => {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
    markIdleTimedOut: () => {
      idleTimedOut = true;
      const err = new LlmTimeoutError(
        'Stream stalled with no chunks received before idle watchdog deadline.'
      );
      controller.abort(err);
    },
    didIdleTimeout: () => idleTimedOut,
  };
}

export async function collectGoogleStreamText(
  stream: AsyncIterable<GoogleStreamChunkLike>,
  onTelemetry?: (event: ProviderTelemetryEvent) => void,
  onChunkActivity?: () => void
): Promise<{
  text: string;
  thoughtText: string;
  finishReason?: string;
  truncated: boolean;
  searchQueries: string[];
  citedSources: CitedSourceItem[];
  hasGroundingMetadata: boolean;
}> {
  let text = '';
  const thoughtParts: string[] = [];
  let finishReason: string | undefined;
  let hasGroundingMetadata = false;
  const searchQueries = new Set<string>();
  const rawSources: CitedSourceItem[] = [];

  for await (const chunk of stream) {
    onChunkActivity?.();
    const candidate = chunk.candidates?.[0];
    const parts = candidate?.content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part.thought) {
          if (typeof part.text === 'string' && part.text.length > 0) {
            thoughtParts.push(part.text);
          }
          onTelemetry?.({ type: 'chunk', isThought: true, textChars: 0 });
          continue;
        }
        if (typeof part.text === 'string' && part.text.length > 0) {
          text += part.text;
          onTelemetry?.({
            type: 'chunk',
            isThought: false,
            textChars: part.text.length,
          });
        }
      }
    } else if (typeof chunk.text === 'string' && chunk.text.length > 0) {
      text += chunk.text;
      onTelemetry?.({
        type: 'chunk',
        isThought: false,
        textChars: chunk.text.length,
      });
    }

    const gm = candidate?.groundingMetadata;
    if (gm) {
      if (
        (Array.isArray(gm.groundingChunks) && gm.groundingChunks.length > 0) ||
        Boolean(gm.searchEntryPoint)
      ) {
        hasGroundingMetadata = true;
      }
      const extracted = extractGoogleGroundingSources(gm);
      if (extracted.sources.length > 0) {
        rawSources.push(...extracted.sources);
      }
      for (const q of extracted.queries) {
        if (!searchQueries.has(q)) {
          searchQueries.add(q);
          hasGroundingMetadata = true;
          onTelemetry?.({ type: 'search_query', query: q });
        }
      }
    }

    const reason = candidate?.finishReason;
    if (reason) {
      finishReason = String(reason);
    }
  }
  return {
    text,
    thoughtText: thoughtParts.join('').trim(),
    finishReason,
    truncated: finishReason === 'MAX_TOKENS',
    searchQueries: Array.from(searchQueries),
    citedSources: normalizeCitedSources(rawSources),
    hasGroundingMetadata,
  };
}

export interface OpenAiStreamChunkLike {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      reasoning_details?: OpenRouterReasoningDetailLike[] | null;
      annotations?: OpenRouterAnnotationLike[] | null;
      tool_calls?: Array<{
        function?: { name?: string; arguments?: string };
      }> | null;
    };
    message?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      reasoning_details?: OpenRouterReasoningDetailLike[] | null;
      annotations?: OpenRouterAnnotationLike[] | null;
    };
    finish_reason?: string | null;
  }>;
}

export async function collectOpenAiStreamText(
  stream: AsyncIterable<OpenAiStreamChunkLike>,
  onTelemetry?: (event: ProviderTelemetryEvent) => void,
  onChunkActivity?: () => void
): Promise<{
  text: string;
  finishReason?: string;
  truncated: boolean;
  reasoningTrace: string | null;
  reasoningType: ReasoningType | null;
  citedSources: CitedSourceItem[];
  searchQueries: string[];
}> {
  let text = '';
  let rawFinishReason: string | undefined;
  const reasoningDetailsAcc: OpenRouterReasoningDetailLike[] = [];
  const plainReasoningParts: string[] = [];
  const annotationsAcc: OpenRouterAnnotationLike[] = [];
  const searchQueries = new Set<string>();
  const toolArgBuffers = new Map<number, string>();

  for await (const chunk of stream) {
    onChunkActivity?.();
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    const message = choice?.message;

    const chunkDetails = delta?.reasoning_details ?? message?.reasoning_details;
    if (Array.isArray(chunkDetails) && chunkDetails.length > 0) {
      reasoningDetailsAcc.push(...chunkDetails);
      const hasVisible = chunkDetails.some(
        (d) =>
          (d.type === 'reasoning.text' && Boolean(d.text)) ||
          (d.type === 'reasoning.summary' && Boolean(d.summary))
      );
      if (hasVisible) {
        onTelemetry?.({ type: 'chunk', isThought: true, textChars: 0 });
      }
    }

    const plainChunk =
      delta?.reasoning ??
      delta?.reasoning_content ??
      message?.reasoning ??
      message?.reasoning_content;
    if (typeof plainChunk === 'string' && plainChunk.length > 0) {
      plainReasoningParts.push(plainChunk);
      if (!Array.isArray(chunkDetails) || chunkDetails.length === 0) {
        onTelemetry?.({ type: 'chunk', isThought: true, textChars: 0 });
      }
    }

    const chunkAnnotations = delta?.annotations ?? message?.annotations;
    if (Array.isArray(chunkAnnotations) && chunkAnnotations.length > 0) {
      annotationsAcc.push(...chunkAnnotations);
    }

    if (Array.isArray(delta?.tool_calls)) {
      delta.tool_calls.forEach((tc, idx) => {
        const argChunk = tc?.function?.arguments;
        if (typeof argChunk === 'string' && argChunk.length > 0) {
          toolArgBuffers.set(idx, (toolArgBuffers.get(idx) ?? '') + argChunk);
        }
      });
    }

    const contentChunk = delta?.content ?? message?.content;
    if (typeof contentChunk === 'string' && contentChunk.length > 0) {
      text += contentChunk;
      onTelemetry?.({
        type: 'chunk',
        isThought: false,
        textChars: contentChunk.length,
      });
    }
    if (choice?.finish_reason) {
      rawFinishReason = choice.finish_reason;
    }
  }

  for (const rawArgs of toolArgBuffers.values()) {
    try {
      const parsedArgs = JSON.parse(rawArgs) as {
        query?: unknown;
        queries?: unknown;
      };
      if (typeof parsedArgs.query === 'string' && parsedArgs.query.trim()) {
        searchQueries.add(parsedArgs.query.trim());
      }
      if (Array.isArray(parsedArgs.queries)) {
        for (const q of parsedArgs.queries) {
          if (typeof q === 'string' && q.trim()) searchQueries.add(q.trim());
        }
      }
    } catch {
      // Ignore partial/non-JSON tool arguments
    }
  }

  const parsedDetails = parseOpenRouterReasoningDetails(reasoningDetailsAcc);
  let reasoningTrace = parsedDetails.reasoningTrace;
  let reasoningType = parsedDetails.reasoningType;
  if (!reasoningTrace && plainReasoningParts.length > 0) {
    const joined = plainReasoningParts.join('').trim();
    if (joined.length > 0) {
      reasoningTrace = joined;
      reasoningType = 'raw';
    }
  }

  const truncated = rawFinishReason === 'length';
  return {
    text,
    finishReason: truncated ? 'MAX_TOKENS' : rawFinishReason,
    truncated,
    reasoningTrace,
    reasoningType,
    citedSources: extractOpenRouterAnnotations(annotationsAcc),
    searchQueries: Array.from(searchQueries),
  };
}

export interface OpenAiResponseStreamEventLike {
  type: string;
  delta?: string;
  item?: {
    type?: string;
    action?: {
      type?: string;
      query?: string;
      queries?: string[];
    };
  };
  response?: {
    status?: string;
    incomplete_details?: { reason?: string | null } | null;
  };
}

export async function collectOpenAiResponsesStream(
  stream: AsyncIterable<OpenAiResponseStreamEventLike>,
  onTelemetry?: (event: ProviderTelemetryEvent) => void,
  onChunkActivity?: () => void
): Promise<{
  text: string;
  finishReason?: string;
  truncated: boolean;
  actualWebSearchUsed: boolean;
  searchQueries: string[];
}> {
  let text = '';
  let finishReason: string | undefined;
  let truncated = false;
  let actualWebSearchUsed = false;
  const searchQueries = new Set<string>();

  for await (const event of stream) {
    onChunkActivity?.();
    if (event.type === 'response.output_text.delta' && event.delta) {
      text += event.delta;
      onTelemetry?.({
        type: 'chunk',
        isThought: false,
        textChars: event.delta.length,
      });
    } else if (
      event.type === 'response.reasoning_text.delta' ||
      event.type === 'response.reasoning_summary_text.delta'
    ) {
      onTelemetry?.({ type: 'chunk', isThought: true, textChars: 0 });
    } else if (
      event.type === 'response.web_search_call.in_progress' ||
      event.type === 'response.web_search_call.searching' ||
      event.type === 'response.web_search_call.completed'
    ) {
      actualWebSearchUsed = true;
    } else if (
      event.type === 'response.output_item.done' &&
      event.item?.type === 'web_search_call'
    ) {
      actualWebSearchUsed = true;
      const action = event.item.action;
      if (action?.query?.trim()) {
        const q = action.query.trim();
        if (!searchQueries.has(q)) {
          searchQueries.add(q);
          onTelemetry?.({ type: 'search_query', query: q });
        }
      }
      if (Array.isArray(action?.queries)) {
        for (const rawQ of action.queries) {
          const q = rawQ.trim();
          if (q && !searchQueries.has(q)) {
            searchQueries.add(q);
            onTelemetry?.({ type: 'search_query', query: q });
          }
        }
      }
    } else if (event.type === 'response.incomplete') {
      const reason = event.response?.incomplete_details?.reason;
      truncated = reason === 'max_output_tokens';
      finishReason = truncated ? 'MAX_TOKENS' : reason ?? 'incomplete';
    } else if (event.type === 'response.completed') {
      if (!finishReason) {
        finishReason = 'STOP';
      }
    }
  }

  return {
    text,
    finishReason,
    truncated,
    actualWebSearchUsed,
    searchQueries: Array.from(searchQueries),
  };
}

export interface AnthropicMessageLike {
  stop_reason?: string | null;
  content: Array<{ type: string; text?: string }>;
}

export function extractAnthropicMessageText(message: AnthropicMessageLike): {
  text: string;
  finishReason?: string;
  truncated: boolean;
} {
  const text = message.content
    .filter((block) => block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('\n')
    .trim();
  const truncated = message.stop_reason === 'max_tokens';
  const finishReason = truncated
    ? 'MAX_TOKENS'
    : message.stop_reason ?? undefined;
  return { text, finishReason, truncated };
}

function getErrorHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: unknown; code?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.code === 'number') return candidate.code;
  return null;
}

function isOnlineUnsupportedError(err: unknown): boolean {
  const status = getErrorHttpStatus(err);
  if (status !== 400 && status !== 404) return false;
  const msg = formatProviderErrorMessage(err);
  return /online|not a valid model|unknown model|no endpoints|not found|unsupported/i.test(
    msg
  );
}

function isThinkingConfigRejectedError(err: unknown): boolean {
  const status = getErrorHttpStatus(err);
  if (status !== 400) {
    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
    if (!/\b400\b|INVALID_ARGUMENT/i.test(rawMsg)) {
      return false;
    }
  }
  const msg = formatProviderErrorMessage(err);
  return /thinking|thinkingConfig|thinking_level|thinkingLevel|includeThoughts|invalid_argument|not supported for this model/i.test(
    msg
  );
}

function isAnthropicThinkingRejectedError(err: unknown): boolean {
  const status = getErrorHttpStatus(err);
  if (status !== 400) return false;
  const msg = formatProviderErrorMessage(err);
  return /thinking|adaptive|budget_tokens|temperature|max_tokens/i.test(msg);
}

export async function defaultProviderCaller(
  input: ProviderCallInput
): Promise<ProviderCallOutput> {
  const timeoutMs = input.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;
  const startedAt = Date.now();
  const streamCtrl = createStreamAbortController(input.signal);
  const watchdog = createIdleWatchdog(input.idleTimeoutMs, () => {
    streamCtrl.markIdleTimedOut();
  });
  const combinedSignal = streamCtrl.controller.signal;

  const cleanup = () => {
    watchdog.clear();
    streamCtrl.cleanup();
  };

  try {
    if (input.provider === 'google') {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY is not configured.');
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { timeout: timeoutMs },
      });

      const runGoogleStream = async (useThinkingConfig: boolean) => {
        const config = buildGoogleGenerateConfig(
          { ...input, signal: combinedSignal },
          useThinkingConfig
        );
        const stream = await ai.models.generateContentStream({
          model: input.apiModel,
          contents: input.userPrompt,
          config,
        });
        return collectGoogleStreamText(
          stream,
          input.onTelemetry,
          watchdog.reset
        );
      };

      const initialThinking =
        !input.disableThinking &&
        (isGemini3Or4Model(input.apiModel) || isGemini25Model(input.apiModel));

      let assembled;
      try {
        assembled = await runGoogleStream(initialThinking);
      } catch (err) {
        if (initialThinking && isThinkingConfigRejectedError(err)) {
          assembled = await runGoogleStream(false);
          input.onNotice?.(
            `Model ${input.apiModel} rejected thinkingConfig (400); retried without thinkingConfig.`
          );
        } else {
          throw err;
        }
      }

      const actualWebSearchUsed =
        input.webSearchEnabled &&
        (assembled.searchQueries.length > 0 || assembled.hasGroundingMetadata);
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
      });
      input.onTelemetry?.({
        type: 'meta',
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
      });
      if (!assembled.text.trim()) {
        if (assembled.truncated) {
          throw new LlmTruncatedError(
            'Google GenAI reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON. Try disabling Web Search or selecting a faster model.'
          );
        }
        throw new Error(
          assembled.finishReason && assembled.finishReason !== 'STOP'
            ? `Google GenAI returned an empty response (finishReason: ${assembled.finishReason}).`
            : 'Google GenAI returned an empty response.'
        );
      }
      return {
        text: assembled.text,
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
        searchQueries: assembled.searchQueries,
        reasoningTrace: assembled.thoughtText || null,
        reasoningType: assembled.thoughtText ? 'summary' : null,
        citedSources: assembled.citedSources,
      };
    }

    if (input.provider === 'anthropic') {
      const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('ANTHROPIC_API_KEY is not configured.');
      }
      const client = new Anthropic({
        apiKey,
        timeout: timeoutMs,
      });

      const runAnthropicWithConfig = async (
        thinkingMode: 'adaptive' | 'enabled' | 'none',
        maxTokens: number
      ): Promise<ProviderCallOutput> => {
        const messages: Anthropic.MessageParam[] = [
          { role: 'user', content: input.userPrompt },
        ];
        const allTextChunks: string[] = [];
        const thoughtParts: string[] = [];
        const searchQueries = new Set<string>();
        const rawSources: CitedSourceItem[] = [];
        let actualWebSearchUsed = false;
        let finalStopReason: string | undefined;
        let truncated = false;

        for (let turn = 0; turn <= LLM_ANTHROPIC_PAUSE_TURN_MAX; turn++) {
          const thinkingParam: Anthropic.ThinkingConfigParam | undefined =
            thinkingMode === 'adaptive'
              ? { type: 'adaptive', display: 'summarized' }
              : thinkingMode === 'enabled'
                ? {
                    type: 'enabled',
                    budget_tokens: Math.max(1024, Math.min(16384, maxTokens - 4096)),
                  }
                : undefined;

          const stream = client.messages.stream(
            {
              model: input.apiModel,
              max_tokens: maxTokens,
              ...(thinkingParam
                ? { thinking: thinkingParam }
                : { temperature: 0.1 }),
              system: input.systemPrompt,
              messages,
              ...(input.webSearchEnabled
                ? {
                    tools: [
                      {
                        type: 'web_search_20250305',
                        name: 'web_search',
                        max_uses: 5,
                      },
                    ],
                  }
                : {}),
            },
            {
              timeout: timeoutMs,
              signal: composeAbortSignal(timeoutMs, combinedSignal),
            }
          );

          for await (const event of stream) {
            watchdog.reset();
            if (event.type === 'content_block_delta') {
              if (event.delta.type === 'thinking_delta') {
                if (
                  'thinking' in event.delta &&
                  typeof event.delta.thinking === 'string' &&
                  event.delta.thinking.length > 0
                ) {
                  thoughtParts.push(event.delta.thinking);
                }
                input.onTelemetry?.({
                  type: 'chunk',
                  isThought: true,
                  textChars: 0,
                });
              } else if (
                event.delta.type === 'text_delta' &&
                event.delta.text.length > 0
              ) {
                input.onTelemetry?.({
                  type: 'chunk',
                  isThought: false,
                  textChars: event.delta.text.length,
                });
              }
            }
          }

          const message = await stream.finalMessage();
          rawSources.push(
            ...extractAnthropicCitations(
              message.content as unknown as Parameters<
                typeof extractAnthropicCitations
              >[0]
            )
          );
          for (const block of message.content) {
            if (block.type === 'server_tool_use' && block.name === 'web_search') {
              actualWebSearchUsed = true;
              const rawInput = block.input as { query?: unknown } | null;
              if (typeof rawInput?.query === 'string' && rawInput.query.trim()) {
                const q = rawInput.query.trim();
                if (!searchQueries.has(q)) {
                  searchQueries.add(q);
                  input.onTelemetry?.({ type: 'search_query', query: q });
                }
              }
            }
          }

          const assembled = extractAnthropicMessageText(message);
          if (assembled.text) {
            allTextChunks.push(assembled.text);
          }
          finalStopReason = assembled.finishReason;
          truncated = assembled.truncated;

          if (
            message.stop_reason === 'pause_turn' &&
            turn < LLM_ANTHROPIC_PAUSE_TURN_MAX
          ) {
            messages.push({
              role: 'assistant',
              content: message.content as Anthropic.ContentBlockParam[],
            });
            continue;
          }
          break;
        }

        const combinedText = allTextChunks.join('\n').trim();
        const combinedThought = thoughtParts.join('').trim();
        return {
          text: combinedText,
          finishReason: finalStopReason,
          truncated,
          actualWebSearchUsed,
          searchQueries: Array.from(searchQueries),
          reasoningTrace: combinedThought || null,
          reasoningType: combinedThought ? 'summary' : null,
          citedSources: normalizeCitedSources(rawSources),
        };
      };

      const initialMode: 'adaptive' | 'enabled' | 'none' = input.disableThinking
        ? 'none'
        : isAnthropicAdaptiveThinkingModel(input.apiModel)
          ? 'adaptive'
          : 'enabled';
      const initialMaxTokens = input.disableThinking
        ? LLM_OUTPUT_MAX_TOKENS
        : LLM_ANTHROPIC_MAX_TOKENS;

      let out: ProviderCallOutput;
      try {
        out = await runAnthropicWithConfig(initialMode, initialMaxTokens);
      } catch (err) {
        if (initialMode !== 'none' && isAnthropicThinkingRejectedError(err)) {
          if (initialMode === 'adaptive') {
            try {
              out = await runAnthropicWithConfig('enabled', initialMaxTokens);
              input.onNotice?.(
                `Anthropic model ${input.apiModel} rejected adaptive thinking; fell back to extended thinking.`
              );
            } catch (secondErr) {
              if (isAnthropicThinkingRejectedError(secondErr)) {
                out = await runAnthropicWithConfig('none', LLM_OUTPUT_MAX_TOKENS);
                input.onNotice?.(
                  `Anthropic model ${input.apiModel} rejected thinking config; retried without thinking.`
                );
              } else {
                throw secondErr;
              }
            }
          } else {
            out = await runAnthropicWithConfig('none', LLM_OUTPUT_MAX_TOKENS);
            input.onNotice?.(
              `Anthropic model ${input.apiModel} rejected thinking config; retried without thinking.`
            );
          }
        } else {
          throw err;
        }
      }

      input.onMetadata?.({
        finishReason: out.finishReason,
        truncated: out.truncated,
        actualWebSearchUsed: out.actualWebSearchUsed,
      });
      input.onTelemetry?.({
        type: 'meta',
        finishReason: out.finishReason,
        truncated: out.truncated,
        actualWebSearchUsed: out.actualWebSearchUsed,
      });
      if (!out.text) {
        if (out.truncated) {
          throw new LlmTruncatedError(
            'Anthropic reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON. Try disabling Web Search or selecting a faster model.'
          );
        }
        throw new Error('Anthropic returned an empty text response.');
      }
      return out;
    }

    if (input.provider === 'openrouter') {
      const apiKey =
        input.apiKeyOverride?.trim() || process.env.OPENROUTER_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('OPENROUTER_API_KEY is not configured.');
      }
      const client = new OpenAI({
        apiKey,
        baseURL: 'https://openrouter.ai/api/v1',
        timeout: timeoutMs,
        defaultHeaders: {
          'X-Title': 'AI Portfolio Benchmark',
        },
      });
      const baseModel = input.apiModel.replace(/:online$/i, '');
      const shouldSendOpenRouterReasoning =
        !input.disableThinking && !/^amazon\/ergo/i.test(baseModel);

      const runChatStream = async (
        modelName: string,
        reasoningOption: 'detailed' | 'effort_only' | 'none',
        useServerWebSearchTool: boolean
      ) => {
        const body: Record<string, unknown> = {
          model: modelName,
          stream: true,
          max_tokens: input.disableThinking ? LLM_OUTPUT_MAX_TOKENS : 32768,
          ...(reasoningOption === 'detailed'
            ? { reasoning: { effort: 'high', summary: 'detailed' } }
            : reasoningOption === 'effort_only'
              ? { reasoning: { effort: 'high' } }
              : { temperature: 0.1 }),
          ...(useServerWebSearchTool
            ? { tools: [{ type: 'openrouter:web_search' }] }
            : {}),
          messages: [
            { role: 'system', content: input.systemPrompt },
            { role: 'user', content: input.userPrompt },
          ],
        };
        const stream = await client.chat.completions.create(
          body as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
          {
            timeout: timeoutMs,
            signal: composeAbortSignal(timeoutMs, combinedSignal),
          }
        );
        return collectOpenAiStreamText(
          stream as AsyncIterable<OpenAiStreamChunkLike>,
          input.onTelemetry,
          watchdog.reset
        );
      };

      const isReasoningRejectedError = (err: unknown): boolean => {
        const status = getErrorHttpStatus(err);
        if (status !== 400) return false;
        return /reasoning|effort|summary/i.test(
          formatProviderErrorMessage(err, [input.apiKeyOverride])
        );
      };

      const isWebSearchToolUnsupportedError = (err: unknown): boolean => {
        const status = getErrorHttpStatus(err);
        if (status !== 400 && status !== 404) return false;
        return /openrouter:web_search|web_search|tools|server tool|not supported/i.test(
          formatProviderErrorMessage(err, [input.apiKeyOverride])
        );
      };

      let usedFallbackWithoutOnline = false;
      let activeReasoning: 'detailed' | 'effort_only' | 'none' =
        shouldSendOpenRouterReasoning ? 'detailed' : 'none';
      let assembled;

      const runWithReasoningFallback = async (
        modelName: string,
        useServerTool: boolean
      ) => {
        try {
          return await runChatStream(modelName, activeReasoning, useServerTool);
        } catch (err) {
          if (activeReasoning === 'detailed' && isReasoningRejectedError(err)) {
            activeReasoning = 'effort_only';
            try {
              return await runChatStream(modelName, 'effort_only', useServerTool);
            } catch (secondErr) {
              if (isReasoningRejectedError(secondErr)) {
                activeReasoning = 'none';
                return runChatStream(modelName, 'none', useServerTool);
              }
              throw secondErr;
            }
          }
          if (activeReasoning === 'effort_only' && isReasoningRejectedError(err)) {
            activeReasoning = 'none';
            return runChatStream(modelName, 'none', useServerTool);
          }
          throw err;
        }
      };

      try {
        assembled = await runWithReasoningFallback(
          baseModel,
          Boolean(input.webSearchEnabled)
        );
      } catch (err) {
        if (input.webSearchEnabled && isWebSearchToolUnsupportedError(err)) {
          try {
            assembled = await runWithReasoningFallback(
              `${baseModel}:online`,
              false
            );
            input.onNotice?.(
              `openrouter:web_search unsupported for ${baseModel}; retried with :online.`
            );
          } catch (onlineErr) {
            if (isOnlineUnsupportedError(onlineErr)) {
              assembled = await runWithReasoningFallback(baseModel, false);
              usedFallbackWithoutOnline = true;
              input.onNotice?.(
                `OpenRouter web search unsupported for ${baseModel}; retried without web search.`
              );
            } else {
              throw onlineErr;
            }
          }
        } else {
          throw err;
        }
      }

      const actualWebSearchUsed =
        input.webSearchEnabled && !usedFallbackWithoutOnline;
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
      });
      input.onTelemetry?.({
        type: 'meta',
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
      });
      if (!assembled.text.trim()) {
        if (assembled.truncated) {
          throw new LlmTruncatedError(
            'OpenRouter reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON. Try disabling Web Search or selecting a faster model.'
          );
        }
        throw new Error('OpenRouter returned an empty completion.');
      }
      return {
        text: assembled.text,
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed,
        searchQueries: assembled.searchQueries,
        reasoningTrace: assembled.reasoningTrace,
        reasoningType: assembled.reasoningType,
        citedSources: assembled.citedSources,
      };
    }

    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (!openaiKey) {
      throw new Error('OPENAI_API_KEY is not configured.');
    }
    const baseUrl = process.env.OPENAI_BASE_URL?.trim() || undefined;
    const isOfficialOpenAi = isOfficialOpenAiBaseUrl(baseUrl);
    const openaiClient = new OpenAI({
      apiKey: openaiKey,
      baseURL: baseUrl,
      timeout: timeoutMs,
    });
    const isReasoningModel = isOpenAiReasoningModel(input.apiModel);

    if (isOfficialOpenAi) {
      const stream = await openaiClient.responses.create(
        {
          model: input.apiModel,
          stream: true,
          instructions: input.systemPrompt,
          input: input.userPrompt,
          max_output_tokens: input.disableThinking
            ? LLM_OUTPUT_MAX_TOKENS
            : LLM_OPENAI_MAX_OUTPUT_TOKENS,
          ...(isReasoningModel && !input.disableThinking
            ? { reasoning: { effort: 'high' as const } }
            : !isReasoningModel
              ? { temperature: 0.1 }
              : {}),
          ...(input.webSearchEnabled
            ? { tools: [{ type: 'web_search' as const }] }
            : {}),
        },
        {
          timeout: timeoutMs,
          signal: composeAbortSignal(timeoutMs, combinedSignal),
        }
      );

      const assembled = await collectOpenAiResponsesStream(
        stream as AsyncIterable<OpenAiResponseStreamEventLike>,
        input.onTelemetry,
        watchdog.reset
      );
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed: assembled.actualWebSearchUsed,
      });
      input.onTelemetry?.({
        type: 'meta',
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed: assembled.actualWebSearchUsed,
      });
      if (!assembled.text.trim()) {
        if (assembled.truncated) {
          throw new LlmTruncatedError(
            'OpenAI Responses API reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON.'
          );
        }
        throw new Error('OpenAI Responses API returned an empty completion.');
      }
      return {
        text: assembled.text,
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
        actualWebSearchUsed: assembled.actualWebSearchUsed,
        searchQueries: assembled.searchQueries,
      };
    }

    if (input.webSearchEnabled) {
      input.onNotice?.(
        'Web search is not supported on this custom OpenAI base URL; generated without web search.'
      );
    }
    const stream = await openaiClient.chat.completions.create(
      {
        model: input.apiModel,
        stream: true,
        ...(isReasoningModel ? {} : { temperature: 0.1 }),
        max_tokens: LLM_OUTPUT_MAX_TOKENS,
        messages: [
          { role: 'system', content: input.systemPrompt },
          { role: 'user', content: input.userPrompt },
        ],
      },
      {
        timeout: timeoutMs,
        signal: composeAbortSignal(timeoutMs, combinedSignal),
      }
    );
    const assembled = await collectOpenAiStreamText(
      stream,
      input.onTelemetry,
      watchdog.reset
    );
    input.onMetadata?.({
      finishReason: assembled.finishReason,
      truncated: assembled.truncated,
      actualWebSearchUsed: false,
    });
    input.onTelemetry?.({
      type: 'meta',
      finishReason: assembled.finishReason,
      truncated: assembled.truncated,
      actualWebSearchUsed: false,
    });
    if (!assembled.text.trim()) {
      if (assembled.truncated) {
        throw new LlmTruncatedError(
          'OpenAI-compatible endpoint reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON.'
        );
      }
      throw new Error('OpenAI-compatible endpoint returned an empty completion.');
    }
    return {
      text: assembled.text,
      finishReason: assembled.finishReason,
      truncated: assembled.truncated,
      actualWebSearchUsed: false,
      searchQueries: [],
    };
  } catch (err) {
    if (streamCtrl.didIdleTimeout()) {
      throw new LlmTimeoutError(
        `Stream stalled with no chunks received for ${Math.round((input.idleTimeoutMs ?? 0) / 1000)}s (elapsed ${Math.max(1, Math.round((Date.now() - startedAt) / 1000))}s).`
      );
    }
    if (input.apiKeyOverride) {
      const rawMsg = err instanceof Error ? err.message : String(err ?? '');
      const redacted = sanitizeSecretText(rawMsg, [input.apiKeyOverride]);
      if (redacted !== rawMsg) {
        const safeErr = new Error(redacted);
        safeErr.name = err instanceof Error ? err.name : 'Error';
        if (typeof (err as { status?: unknown })?.status === 'number') {
          (safeErr as { status?: number }).status = (
            err as { status: number }
          ).status;
        }
        throw safeErr;
      }
    }
    throw err;
  } finally {
    cleanup();
  }
}

export function sanitizeSecretText(
  message: string,
  extraSecrets: Array<string | undefined> = []
): string {
  let out = message
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/Bearer\s+[0-9A-Za-z._-]{8,}/gi, 'Bearer [redacted]');
  for (const secret of extraSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6 && out.includes(trimmed)) {
      out = out.split(trimmed).join('[redacted]');
    }
  }
  return out;
}

export function isUpstreamGatewayTimeoutError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  let depth = 0;

  while (
    current &&
    typeof current === 'object' &&
    depth < 5 &&
    !seen.has(current)
  ) {
    seen.add(current);
    if (current instanceof LlmGatewayTimeoutError) {
      return true;
    }
    const candidate = current as {
      status?: unknown;
      code?: unknown;
      name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (candidate.status === 504 || candidate.code === 504) {
      return true;
    }
    const msg =
      typeof candidate.message === 'string' ? candidate.message : '';
    const name = typeof candidate.name === 'string' ? candidate.name : '';
    if (
      /\b504\b|gateway\s*timeout|deadline_exceeded/i.test(msg) ||
      /gateway\s*timeout/i.test(name)
    ) {
      return true;
    }
    current = candidate.cause;
    depth++;
  }

  return false;
}

export function isTimeoutError(err: unknown): boolean {
  if (isUpstreamGatewayTimeoutError(err)) {
    return false;
  }

  const seen = new Set<unknown>();
  let current: unknown = err;
  let depth = 0;

  while (current && typeof current === 'object' && depth < 5 && !seen.has(current)) {
    seen.add(current);
    if (current instanceof LlmTimeoutError) {
      return true;
    }
    const candidate = current as {
      name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const name = typeof candidate.name === 'string' ? candidate.name : '';
    if (
      name === 'AbortError' ||
      name === 'TimeoutError' ||
      name === 'APIUserAbortError' ||
      name === 'APIConnectionTimeoutError' ||
      name === 'RequestTimeoutError' ||
      name === 'ContinuationTimeoutError'
    ) {
      return true;
    }
    if (
      typeof candidate.message === 'string' &&
      /\b(timed?\s*out|timeout|aborted)\b/i.test(candidate.message)
    ) {
      return true;
    }
    current = candidate.cause;
    depth++;
  }

  return false;
}

export function formatProviderErrorMessage(
  err: unknown,
  extraSecrets: Array<string | undefined> = []
): string {
  if (isUpstreamGatewayTimeoutError(err)) {
    return err instanceof LlmGatewayTimeoutError
      ? err.message
      : LLM_GATEWAY_TIMEOUT_MESSAGE;
  }

  if (isTimeoutError(err)) {
    return err instanceof LlmTimeoutError
      ? err.message
      : LLM_LOCAL_TIMEOUT_MESSAGE;
  }

  if (err instanceof LlmTruncatedError) {
    return err.message;
  }

  const errObj =
    err && typeof err === 'object'
      ? (err as { name?: unknown; status?: unknown; code?: unknown; message?: unknown })
      : null;

  let status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
        ? errObj.code
        : null;

  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  let extracted = raw.trim();

  // Handle single or double-wrapped "<status> {json...}" errors (e.g. @google/genai, Anthropic)
  for (let depth = 0; depth < 3; depth++) {
    const prefixedJson = extracted.match(/^(\d{3})\s+(\{[\s\S]*\})$/);
    if (prefixedJson) {
      status = status ?? Number(prefixedJson[1]);
      extracted = prefixedJson[2].trim();
    }
    if (!extracted.startsWith('{')) break;
    try {
      const parsed = JSON.parse(extracted) as {
        error?: { code?: number; message?: string; status?: string };
        message?: string;
      };
      if (typeof parsed.error?.code === 'number' && !status) {
        status = parsed.error.code;
      }
      const nested = parsed.error?.message ?? parsed.message;
      if (typeof nested === 'string' && nested.trim()) {
        extracted = nested.trim();
        continue;
      }
    } catch {
      break;
    }
    break;
  }

  const sanitized = sanitizeSecretText(extracted, extraSecrets)
    .replace(/\s+/g, ' ')
    .trim();
  if (status && !sanitized.startsWith(String(status))) {
    return `${status} ${sanitized}`;
  }
  return sanitized || 'Model generation failed';
}

function normalizeProviderCallOutput(
  output: string | ProviderCallOutput
): ProviderCallOutput {
  if (typeof output === 'string') {
    return { text: output };
  }
  return output;
}

async function executeLlmWithRepair<T>(params: {
  promptText: string;
  modelId: string;
  provider?: LlmProvider;
  apiModel?: string;
  webSearchEnabled: boolean;
  maxRetries: number;
  primaryTimeoutMs: number;
  primarySystemPrompt: string;
  primaryUserPrompt: string;
  repairSystemPrompt: string;
  repairSchemaHint: string;
  signal?: AbortSignal;
  onStage?: (stage: 'llm_generating' | 'llm_repair', message: string) => void;
  parseOutput: (rawText: string, capturedSources: CitedSourceItem[]) => T;
  callProvider: ProviderCaller;
}): Promise<{
  parsed: T;
  provider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  attempts: number;
  note?: string;
  reasoningTrace?: string | null;
  reasoningType?: ReasoningType | null;
  citedSources?: CitedSourceItem[];
  searchQueries?: string[];
}> {
  const { provider, apiModel } = resolveModelAndProvider(
    params.modelId,
    params.provider,
    params.apiModel
  );

  let onlineFallbackUsed = false;
  let webSearchUnsupported = false;
  let actualWebSearchUsed: boolean | undefined;
  let callNotice: string | undefined;
  let lastRawText = '';
  let lastError: Error | null = null;
  let lastFinishReason: string | undefined;
  let lastTruncated = false;
  let capturedReasoningTrace: string | null = null;
  let capturedReasoningType: ReasoningType | null = null;
  let capturedSources: CitedSourceItem[] = [];
  let capturedQueries: string[] = [];

  const invokeOnce = async (callInput: ProviderCallInput): Promise<string> => {
    lastFinishReason = undefined;
    lastTruncated = false;

    if (params.signal?.aborted) {
      const cancelErr = new Error('Generation cancelled.');
      cancelErr.name = 'AbortError';
      throw cancelErr;
    }

    let rawResult: string | ProviderCallOutput;
    try {
      rawResult = await params.callProvider({
        ...callInput,
        signal: params.signal,
        onNotice: (msg) => {
          callNotice = msg;
          if (msg.includes(':online')) {
            onlineFallbackUsed = true;
          }
          if (/web search is not supported/i.test(msg)) {
            webSearchUnsupported = true;
          }
        },
        onMetadata: (meta) => {
          if (meta.finishReason) {
            lastFinishReason = meta.finishReason;
          }
          if (meta.truncated !== undefined) {
            lastTruncated = meta.truncated;
          }
          if (meta.actualWebSearchUsed !== undefined) {
            actualWebSearchUsed = meta.actualWebSearchUsed;
          }
        },
      });
    } catch (err) {
      if (params.signal?.aborted) {
        const cancelErr = new Error('Generation cancelled.');
        cancelErr.name = 'AbortError';
        throw cancelErr;
      }
      if (isUpstreamGatewayTimeoutError(err)) {
        throw new LlmGatewayTimeoutError(LLM_GATEWAY_TIMEOUT_MESSAGE);
      }
      if (isTimeoutError(err)) {
        throw new LlmTimeoutError(LLM_LOCAL_TIMEOUT_MESSAGE);
      }
      throw err;
    }

    const normalized = normalizeProviderCallOutput(rawResult);
    if (normalized.finishReason) {
      lastFinishReason = normalized.finishReason;
    }
    if (
      normalized.truncated !== undefined ||
      normalized.finishReason === 'MAX_TOKENS'
    ) {
      lastTruncated =
        Boolean(normalized.truncated) || normalized.finishReason === 'MAX_TOKENS';
    }
    if (normalized.actualWebSearchUsed !== undefined) {
      actualWebSearchUsed = normalized.actualWebSearchUsed;
    }
    if (!callInput.disableThinking) {
      if (normalized.reasoningTrace) {
        capturedReasoningTrace = normalized.reasoningTrace;
        capturedReasoningType = normalized.reasoningType ?? null;
      }
      if (
        Array.isArray(normalized.citedSources) &&
        normalized.citedSources.length > 0
      ) {
        capturedSources = normalizeCitedSources([
          ...capturedSources,
          ...normalized.citedSources,
        ]);
      }
      if (
        Array.isArray(normalized.searchQueries) &&
        normalized.searchQueries.length > 0
      ) {
        capturedQueries = Array.from(
          new Set([...capturedQueries, ...normalized.searchQueries])
        );
      }
    }
    return normalized.text;
  };

  for (let attempt = 1; attempt <= params.maxRetries + 1; attempt++) {
    const isRepairPass = attempt > 1;
    params.onStage?.(
      isRepairPass ? 'llm_repair' : 'llm_generating',
      isRepairPass
        ? 'Repairing JSON formatting...'
        : 'Thinking & generating picks...'
    );

    const raw = await invokeOnce({
      provider,
      apiModel,
      systemPrompt: isRepairPass
        ? params.repairSystemPrompt
        : params.primarySystemPrompt,
      userPrompt: isRepairPass
        ? [
            buildJsonRepairUserPrompt(
              params.promptText,
              lastRawText,
              lastError?.message ?? 'Invalid JSON'
            ),
            params.repairSchemaHint,
          ].join('\n\n')
        : params.primaryUserPrompt,
      webSearchEnabled: isRepairPass ? false : params.webSearchEnabled,
      ...(isRepairPass ? { disableThinking: true } : {}),
      timeoutMs: isRepairPass ? LLM_REPAIR_TIMEOUT_MS : params.primaryTimeoutMs,
    });
    lastRawText = raw;

    try {
      const parsed = params.parseOutput(raw, capturedSources);
      const effectiveModel =
        provider === 'openrouter' &&
        params.webSearchEnabled &&
        !onlineFallbackUsed &&
        !apiModel.endsWith(':online')
          ? `${apiModel}:online`
          : apiModel;

      return {
        parsed,
        provider,
        apiModelUsed: effectiveModel,
        webSearchEnabled:
          onlineFallbackUsed || webSearchUnsupported
            ? false
            : (actualWebSearchUsed ?? params.webSearchEnabled),
        attempts: attempt,
        note: callNotice,
        reasoningTrace: capturedReasoningTrace,
        reasoningType: capturedReasoningType,
        citedSources: capturedSources,
        searchQueries: capturedQueries,
      };
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error('Malformed LLM JSON response');
      if (lastTruncated || lastFinishReason === 'MAX_TOKENS') {
        throw new LlmTruncatedError(
          `Model output truncated at max output tokens (finishReason: MAX_TOKENS): ${lastError.message}. Try requesting fewer stocks, disabling Web Search, or selecting a faster model.`
        );
      }
    }
  }

  throw new Error(
    `Model ${params.modelId} failed structured JSON validation after ${params.maxRetries + 1} attempts: ${lastError?.message ?? 'unknown error'}`
  );
}

export async function generatePortfolioWithLlm(
  req: LlmGenerationRequest,
  callProvider: ProviderCaller = defaultProviderCaller
): Promise<LlmGenerationResult> {
  const market = normalizeMarketCode(req.market);
  const marketCfg = getMarketConfig(market);
  const webSearchEnabled = req.webSearchEnabled ?? true;
  const maxRetries = Math.max(0, req.maxRetries ?? 1);
  const requestedCount = detectRequestedStockCount(req.promptText);
  const maxRationaleWords = getMaxRationaleWords(requestedCount);

  const out = await executeLlmWithRepair({
    promptText: req.promptText,
    modelId: req.modelId,
    provider: req.provider,
    apiModel: req.apiModel,
    webSearchEnabled,
    maxRetries,
    primaryTimeoutMs: LLM_REQUEST_TIMEOUT_MS,
    primarySystemPrompt: buildSystemPrompt(
      maxRationaleWords,
      getCurrentDateIsoForMarket(market),
      webSearchEnabled,
      market,
      req.allowedUniverse
    ),
    primaryUserPrompt: [
      `Investment Prompt: ${req.promptText.trim()}`,
      `Benchmark Index: ${marketCfg.benchmarkName} (${marketCfg.benchmarkSymbol})`,
      ...(webSearchEnabled
        ? [
            'First perform 2–4 broad live web searches and write 2–3 short bullet lines summarizing the current market leaders you found, then output the ```json portfolio block.',
          ]
        : []),
    ].join('\n'),
    repairSystemPrompt: buildJsonRepairSystemPrompt(maxRationaleWords),
    repairSchemaHint:
      market === 'US'
        ? 'Match schema { "title": string, "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] } with bare Yahoo US tickers (e.g. BRK-B).'
        : 'Match schema { "title": string, "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] }.',
    signal: req.signal,
    onStage: req.onStage,
    parseOutput: (raw, capturedSources) =>
      parseAndValidateLlmJson(raw, maxRationaleWords, capturedSources),
    callProvider,
  });

  return {
    title: out.parsed.title,
    ...(out.parsed.methodology_notes
      ? { methodology_notes: out.parsed.methodology_notes }
      : {}),
    ...(out.parsed.excluded_candidates
      ? { excluded_candidates: out.parsed.excluded_candidates }
      : {}),
    ...(out.parsed.limitations ? { limitations: out.parsed.limitations } : {}),
    holdings: out.parsed.holdings,
    modelId: req.modelId,
    modelProvider: out.provider,
    apiModelUsed: out.apiModelUsed,
    webSearchEnabled: out.webSearchEnabled,
    generationMode: 'api_web_search',
    conciseRationaleEnforced: true,
    attempts: out.attempts,
    ...(out.note ? { note: out.note } : {}),
    reasoningTrace: out.reasoningTrace ?? null,
    reasoningType: out.reasoningType ?? null,
    citedSources: out.citedSources ?? [],
    searchQueries: out.searchQueries ?? [],
  };
}

export async function generateReplacementHoldingsWithLlm(
  req: LlmReplacementRequest,
  callProvider: ProviderCaller = defaultProviderCaller
): Promise<LlmReplacementResult> {
  const market = normalizeMarketCode(req.market);
  const isUs = market === 'US';
  const webSearchEnabled = req.webSearchEnabled ?? true;
  const maxRetries = Math.max(0, req.maxRetries ?? 1);
  const targetCount = Math.min(5, Math.max(1, Math.floor(req.missingCount)));
  const normalizeSym = (raw: string) =>
    isUs
      ? raw.trim().toUpperCase().replace(/\.(?:US|NS)$/i, '').replace(/[./]/g, '-')
      : raw.trim().toUpperCase().replace(/\.NS$/i, '');
  const excluded = Array.from(
    new Set(req.excludeSymbols.map(normalizeSym).filter(Boolean))
  );
  const excludedSet = new Set(excluded);
  const todayLocal = getCurrentDateIsoForMarket(market);

  const primarySystemPrompt = [
    isUs
      ? 'You are a US equity portfolio research assistant.'
      : 'You are an Indian equity portfolio research assistant.',
    buildActiveListingGuardrail(todayLocal, webSearchEnabled, market),
    isUs
      ? `Select ONLY ${targetCount} replacement NYSE/NASDAQ-listed US equity holding${targetCount === 1 ? '' : 's'} matching the original investment criteria.`
      : `Select ONLY ${targetCount} replacement NSE-listed Indian equity holding${targetCount === 1 ? '' : 's'} matching the original investment criteria.`,
    excluded.length > 0
      ? `Strictly EXCLUDE all of these already-selected or rejected tickers: ${excluded.join(', ')}.`
      : isUs
        ? 'Use bare Yahoo US ticker symbols (hyphenated share classes like BRK-B, never .NS).'
        : 'Use exact NSE ticker symbols (without .NS suffix).',
    'Keep every holding rationale strictly concise (<= 12 words maximum).',
    'Return ONLY raw JSON matching this exact schema (no markdown commentary outside JSON):',
    '{ "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis" }] }',
  ].join('\n');

  const repairSystemPrompt = [
    'You are a strict JSON repair formatter.',
    'Do NOT perform web searches or add commentary.',
    'Return ONLY raw JSON matching: { "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis (<= 12 words)" }] }.',
  ].join('\n');

  const out = await executeLlmWithRepair({
    promptText: req.promptText,
    modelId: req.modelId,
    provider: req.provider,
    apiModel: req.apiModel,
    webSearchEnabled,
    maxRetries,
    primaryTimeoutMs: LLM_REPLACEMENT_TIMEOUT_MS,
    primarySystemPrompt,
    primaryUserPrompt: [
      `Original Investment Prompt: ${req.promptText.trim()}`,
      `Replacement slots needed: ${targetCount}`,
      excluded.length > 0
        ? `Excluded tickers: ${excluded.join(', ')}`
        : undefined,
    ]
      .filter(Boolean)
      .join('\n'),
    repairSystemPrompt,
    repairSchemaHint:
      'Match schema { "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] }.',
    parseOutput: (raw) => {
      const jsonText = extractJsonObjectText(raw);
      const parsedJson: unknown = JSON.parse(jsonText);
      const validated = llmReplacementHoldingsSchema.parse(parsedJson);
      const filtered = validated.holdings
        .map((h) => ({
          symbol: normalizeSym(h.symbol),
          weight_pct: Number(h.weight_pct),
          rationale: enforceWordLimit(h.rationale, 12),
        }))
        .filter((h) => h.symbol && !excludedSet.has(h.symbol));

      if (filtered.length === 0) {
        throw new Error(
          isUs
            ? 'Replacement response contained no valid non-excluded US tickers.'
            : 'Replacement response contained no valid non-excluded NSE tickers.'
        );
      }
      return filtered.slice(0, targetCount);
    },
    callProvider,
  });

  return {
    holdings: out.parsed,
    modelId: req.modelId,
    modelProvider: out.provider,
    apiModelUsed: out.apiModelUsed,
    webSearchEnabled: out.webSearchEnabled,
    attempts: out.attempts,
    ...(out.note ? { note: out.note } : {}),
  };
}
