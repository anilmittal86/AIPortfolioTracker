import Anthropic from '@anthropic-ai/sdk';
import {
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentConfig,
} from '@google/genai';
import OpenAI from 'openai';
import { z } from 'zod';
import {
  MODEL_PRESETS,
  type LlmProvider,
  type ModelPreset,
} from '@/lib/llm/models';

export { MODEL_PRESETS, type LlmProvider, type ModelPreset };

export const llmHoldingSchema = z.object({
  symbol: z.string().trim().min(1).max(30),
  weight_pct: z.coerce.number().positive().max(100),
  rationale: z.string().trim().min(1).max(400),
});

export const llmPortfolioSchema = z.object({
  title: z.string().trim().min(1).max(140),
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
export const LLM_OUTPUT_MAX_TOKENS = 16384;
export const LLM_GOOGLE_MAX_OUTPUT_TOKENS = 32768;

export const LLM_GATEWAY_TIMEOUT_MESSAGE =
  'Google API returned 504 Gateway Timeout while running High Thinking + Web Search. Retry once, disable Web Search (keeps High Thinking), or try Gemini 4 Neon.';

export const LLM_LOCAL_TIMEOUT_MESSAGE =
  'Request timed out after 210s waiting for provider response.';

export const LLM_TIMEOUT_ERROR_MESSAGE = LLM_LOCAL_TIMEOUT_MESSAGE;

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
}

export interface LlmGenerationRequest {
  promptText: string;
  modelId: string;
  provider?: LlmProvider;
  apiModel?: string;
  webSearchEnabled?: boolean;
  maxRetries?: number;
  signal?: AbortSignal;
  onStage?: (stage: 'llm_generating' | 'llm_repair', message: string) => void;
}

export interface LlmGenerationResult {
  title: string;
  holdings: LlmHoldingOutput[];
  modelId: string;
  modelProvider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  generationMode: 'api_web_search';
  conciseRationaleEnforced: boolean;
  attempts: number;
  note?: string;
}

export interface LlmReplacementRequest {
  promptText: string;
  modelId: string;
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
  disableThinking?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
  onMetadata?: (meta: ProviderMetadata) => void;
}

export interface ProviderCallOutput {
  text: string;
  finishReason?: string;
  truncated?: boolean;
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
  if (
    (requestedCount !== null && requestedCount >= 15) ||
    (actualCount !== undefined && actualCount >= 15)
  ) {
    return 12;
  }
  return 18;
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

export function getCurrentIstDateIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function buildActiveListingGuardrail(
  todayIst: string = getCurrentIstDateIso(),
  webSearchEnabled = true
): string {
  const lines = [
    `Today is ${todayIst}. Every selected ticker MUST be actively trading on NSE as of today. Strictly exclude known delisted, suspended, merged/amalgamated, or old pre-rename tickers.`,
  ];
  if (webSearchEnabled) {
    lines.push(
      'Keep web research focused: run at most 2–3 broad screening searches total to verify macro/fundamental candidates. Do NOT run individual per-ticker listing lookup searches.'
    );
  }
  return lines.join('\n');
}

export function buildSystemPrompt(
  maxRationaleWords: number,
  todayIst: string = getCurrentIstDateIso(),
  webSearchEnabled = true
): string {
  const rationaleRule = `Keep every holding rationale strictly concise (<= ${maxRationaleWords} words maximum) to prevent output truncation.`;

  return [
    'You are an Indian equity portfolio research assistant.',
    buildActiveListingGuardrail(todayIst, webSearchEnabled),
    'Select NSE-listed Indian equities only (use exact NSE ticker symbols such as RELIANCE, TCS, CDSL without .NS suffixes).',
    'Portfolio weights (weight_pct) must be positive numbers summing to exactly 100.00.',
    rationaleRule,
    'Return ONLY raw JSON matching this exact schema (no markdown commentary outside JSON):',
    '{ "title": "Short descriptive portfolio title", "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis" }] }',
  ].join('\n');
}

function buildJsonRepairSystemPrompt(maxRationaleWords: number): string {
  return [
    'You are a strict JSON repair formatter.',
    'Do NOT perform web searches or add extra explanation.',
    `Keep every holding rationale strictly concise (<= ${maxRationaleWords} words maximum).`,
    'Return ONLY raw JSON matching this exact schema:',
    '{ "title": "Short descriptive portfolio title", "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis" }] }',
  ].join('\n');
}

function buildJsonRepairUserPrompt(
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

export function extractJsonObjectText(rawText: string): string {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : rawText).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Response does not contain a JSON object.');
  }
  return candidate.slice(start, end + 1);
}

export function enforceWordLimit(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}...`;
}

export function parseAndValidateLlmJson(
  rawText: string,
  maxRationaleWords = 18
): LlmPortfolioOutput {
  const jsonText = extractJsonObjectText(rawText);
  const parsedJson: unknown = JSON.parse(jsonText);
  const validated = llmPortfolioSchema.parse(parsedJson);
  const effectiveMaxWords = Math.min(
    maxRationaleWords,
    validated.holdings.length >= 15 ? 12 : 18
  );

  return {
    title: validated.title.trim(),
    holdings: validated.holdings.map((h) => ({
      symbol: h.symbol.trim().toUpperCase().replace(/\.NS$/i, ''),
      weight_pct: Number(h.weight_pct),
      rationale: enforceWordLimit(h.rationale, effectiveMaxWords),
    })),
  };
}

export interface GoogleStreamChunkLike {
  text?: string;
  candidates?: Array<{
    finishReason?: unknown;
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

  let thinkingConfig: GenerateContentConfig['thinkingConfig'];
  if (includeThinkingConfig && !input.disableThinking) {
    if (isV34) {
      thinkingConfig = {
        thinkingLevel: ThinkingLevel.HIGH,
        includeThoughts: false,
      };
    } else if (isV25) {
      thinkingConfig = {
        includeThoughts: false,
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

export async function collectGoogleStreamText(
  stream: AsyncIterable<GoogleStreamChunkLike>
): Promise<{ text: string; finishReason?: string; truncated: boolean }> {
  let text = '';
  let finishReason: string | undefined;
  for await (const chunk of stream) {
    const chunkText = extractGoogleChunkText(chunk);
    if (chunkText) {
      text += chunkText;
    }
    const reason = chunk.candidates?.[0]?.finishReason;
    if (reason) {
      finishReason = String(reason);
    }
  }
  return {
    text,
    finishReason,
    truncated: finishReason === 'MAX_TOKENS',
  };
}

export interface OpenAiStreamChunkLike {
  choices?: Array<{
    delta?: { content?: string | null };
    finish_reason?: string | null;
  }>;
}

export async function collectOpenAiStreamText(
  stream: AsyncIterable<OpenAiStreamChunkLike>
): Promise<{ text: string; finishReason?: string; truncated: boolean }> {
  let text = '';
  let rawFinishReason: string | undefined;
  for await (const chunk of stream) {
    const choice = chunk.choices?.[0];
    if (choice?.delta?.content) {
      text += choice.delta.content;
    }
    if (choice?.finish_reason) {
      rawFinishReason = choice.finish_reason;
    }
  }
  const truncated = rawFinishReason === 'length';
  return {
    text,
    finishReason: truncated ? 'MAX_TOKENS' : rawFinishReason,
    truncated,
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

export async function defaultProviderCaller(
  input: ProviderCallInput
): Promise<string> {
  const timeoutMs = input.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;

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
      const config = buildGoogleGenerateConfig(input, useThinkingConfig);
      const stream = await ai.models.generateContentStream({
        model: input.apiModel,
        contents: input.userPrompt,
        config,
      });
      return collectGoogleStreamText(stream);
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

    if (assembled.finishReason) {
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
      });
    }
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
    return assembled.text;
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
    const stream = client.messages.stream(
      {
        model: input.apiModel,
        max_tokens: LLM_OUTPUT_MAX_TOKENS,
        system: input.systemPrompt,
        messages: [{ role: 'user', content: input.userPrompt }],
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
        signal: composeAbortSignal(timeoutMs, input.signal),
      }
    );

    const message = await stream.finalMessage();
    const assembled = extractAnthropicMessageText(message);
    if (assembled.finishReason) {
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
      });
    }
    if (!assembled.text) {
      if (assembled.truncated) {
        throw new LlmTruncatedError(
          'Anthropic reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON. Try disabling Web Search or selecting a faster model.'
        );
      }
      throw new Error('Anthropic returned an empty text response.');
    }
    return assembled.text;
  }

  if (input.provider === 'openrouter') {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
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
    const effectiveModel =
      input.webSearchEnabled && !input.apiModel.endsWith(':online')
        ? `${input.apiModel}:online`
        : input.apiModel;

    const runChatStream = async (modelName: string) => {
      const stream = await client.chat.completions.create(
        {
          model: modelName,
          stream: true,
          temperature: 0.1,
          max_tokens: LLM_OUTPUT_MAX_TOKENS,
          messages: [
            { role: 'system', content: input.systemPrompt },
            { role: 'user', content: input.userPrompt },
          ],
        },
        {
          timeout: timeoutMs,
          signal: composeAbortSignal(timeoutMs, input.signal),
        }
      );
      return collectOpenAiStreamText(stream);
    };

    let assembled;
    try {
      assembled = await runChatStream(effectiveModel);
    } catch (err) {
      if (effectiveModel !== input.apiModel && isOnlineUnsupportedError(err)) {
        try {
          assembled = await runChatStream(input.apiModel);
          input.onNotice?.(
            `OpenRouter :online suffix unsupported for ${input.apiModel}; retried without :online.`
          );
        } catch (retryErr) {
          throw new Error(
            `OpenRouter :online unsupported and fallback "${input.apiModel}" failed: ${formatProviderErrorMessage(retryErr)}`
          );
        }
      } else {
        throw err;
      }
    }

    if (assembled.finishReason) {
      input.onMetadata?.({
        finishReason: assembled.finishReason,
        truncated: assembled.truncated,
      });
    }
    if (!assembled.text.trim()) {
      if (assembled.truncated) {
        throw new LlmTruncatedError(
          'OpenRouter reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON. Try disabling Web Search or selecting a faster model.'
        );
      }
      throw new Error('OpenRouter returned an empty completion.');
    }
    return assembled.text;
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }
  if (input.webSearchEnabled) {
    input.onNotice?.(
      'Web search is not supported on this OpenAI endpoint; generated without web search.'
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL?.trim() || undefined;
  const openaiClient = new OpenAI({
    apiKey: openaiKey,
    baseURL: baseUrl,
    timeout: timeoutMs,
  });
  const isReasoningModel = /^(?:o[134](?:\b|-)|gpt-5(?:\b|-))/i.test(
    input.apiModel
  );
  const stream = await openaiClient.chat.completions.create(
    {
      model: input.apiModel,
      stream: true,
      ...(isReasoningModel ? {} : { temperature: 0.1 }),
      ...(isReasoningModel && !baseUrl
        ? { max_completion_tokens: LLM_OUTPUT_MAX_TOKENS }
        : { max_tokens: LLM_OUTPUT_MAX_TOKENS }),
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: input.userPrompt },
      ],
    },
    {
      timeout: timeoutMs,
      signal: composeAbortSignal(timeoutMs, input.signal),
    }
  );
  const assembled = await collectOpenAiStreamText(stream);
  if (assembled.finishReason) {
    input.onMetadata?.({
      finishReason: assembled.finishReason,
      truncated: assembled.truncated,
    });
  }
  if (!assembled.text.trim()) {
    if (assembled.truncated) {
      throw new LlmTruncatedError(
        'OpenAI-compatible endpoint reached max output tokens (finishReason: MAX_TOKENS) before emitting JSON.'
      );
    }
    throw new Error('OpenAI-compatible endpoint returned an empty completion.');
  }
  return assembled.text;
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

  // Handle "<status> {json...}" format used by some SDKs (e.g. Anthropic)
  const prefixedJson = extracted.match(/^(\d{3})\s+(\{[\s\S]*\})$/);
  if (prefixedJson) {
    status = status ?? Number(prefixedJson[1]);
    extracted = prefixedJson[2];
  }

  if (extracted.startsWith('{')) {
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
      }
    } catch {
      // Fall through with raw text
    }
  }

  const sanitized = sanitizeSecretText(extracted, extraSecrets);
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
  parseOutput: (rawText: string) => T;
  callProvider: ProviderCaller;
}): Promise<{
  parsed: T;
  provider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  attempts: number;
  note?: string;
}> {
  const { provider, apiModel } = resolveModelAndProvider(
    params.modelId,
    params.provider,
    params.apiModel
  );

  let onlineFallbackUsed = false;
  let webSearchUnsupported = provider === 'openai' && params.webSearchEnabled;
  let callNotice: string | undefined;
  let lastRawText = '';
  let lastError: Error | null = null;
  let lastFinishReason: string | undefined;
  let lastTruncated = false;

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
      const parsed = params.parseOutput(raw);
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
            : params.webSearchEnabled,
        attempts: attempt,
        note: callNotice,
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
      getCurrentIstDateIso(),
      webSearchEnabled
    ),
    primaryUserPrompt: `Investment Prompt: ${req.promptText.trim()}\nBenchmark Index: Nifty 500 (^CRSLDX)`,
    repairSystemPrompt: buildJsonRepairSystemPrompt(maxRationaleWords),
    repairSchemaHint:
      'Match schema { "title": string, "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] }.',
    signal: req.signal,
    onStage: req.onStage,
    parseOutput: (raw) => parseAndValidateLlmJson(raw, maxRationaleWords),
    callProvider,
  });

  return {
    title: out.parsed.title,
    holdings: out.parsed.holdings,
    modelId: req.modelId,
    modelProvider: out.provider,
    apiModelUsed: out.apiModelUsed,
    webSearchEnabled: out.webSearchEnabled,
    generationMode: 'api_web_search',
    conciseRationaleEnforced: true,
    attempts: out.attempts,
    ...(out.note ? { note: out.note } : {}),
  };
}

export async function generateReplacementHoldingsWithLlm(
  req: LlmReplacementRequest,
  callProvider: ProviderCaller = defaultProviderCaller
): Promise<LlmReplacementResult> {
  const webSearchEnabled = req.webSearchEnabled ?? true;
  const maxRetries = Math.max(0, req.maxRetries ?? 1);
  const targetCount = Math.min(5, Math.max(1, Math.floor(req.missingCount)));
  const excluded = Array.from(
    new Set(
      req.excludeSymbols
        .map((s) => s.trim().toUpperCase().replace(/\.NS$/i, ''))
        .filter(Boolean)
    )
  );
  const excludedSet = new Set(excluded);
  const todayIst = getCurrentIstDateIso();

  const primarySystemPrompt = [
    'You are an Indian equity portfolio research assistant.',
    buildActiveListingGuardrail(todayIst, webSearchEnabled),
    `Select ONLY ${targetCount} replacement NSE-listed Indian equity holding${targetCount === 1 ? '' : 's'} matching the original investment criteria.`,
    excluded.length > 0
      ? `Strictly EXCLUDE all of these already-selected or rejected tickers: ${excluded.join(', ')}.`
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
          symbol: h.symbol.trim().toUpperCase().replace(/\.NS$/i, ''),
          weight_pct: Number(h.weight_pct),
          rationale: enforceWordLimit(h.rationale, 12),
        }))
        .filter((h) => h.symbol && !excludedSet.has(h.symbol));

      if (filtered.length === 0) {
        throw new Error(
          'Replacement response contained no valid non-excluded NSE tickers.'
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
