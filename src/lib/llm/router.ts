import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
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

export type LlmHoldingOutput = z.infer<typeof llmHoldingSchema>;
export type LlmPortfolioOutput = z.infer<typeof llmPortfolioSchema>;

export const LLM_REQUEST_TIMEOUT_MS = 60_000;

export interface LlmGenerationRequest {
  promptText: string;
  modelId: string;
  provider?: LlmProvider;
  apiModel?: string;
  webSearchEnabled?: boolean;
  maxRetries?: number;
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

export interface ProviderCallInput {
  provider: LlmProvider;
  apiModel: string;
  systemPrompt: string;
  userPrompt: string;
  webSearchEnabled: boolean;
  onNotice?: (message: string) => void;
}

export type ProviderCaller = (input: ProviderCallInput) => Promise<string>;

export function detectRequestedStockCount(promptText: string): number | null {
  const match = promptText.match(
    /\b(\d{1,3})\s+(?:indian\s+)?(?:smallcap|midcap|largecap|nifty\s*\d*|nse|bse)?\s*(?:companies|stocks|equities|tickers|holdings|names|picks)\b/i
  );
  if (match) {
    return Number(match[1]);
  }
  const fallback = promptText.match(/\bfind\s+(\d{1,3})\b/i);
  return fallback ? Number(fallback[1]) : null;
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
    if (preset.id === 'gemini-4-neon' && process.env.GEMINI_MODEL_ID?.trim()) {
      apiModel = process.env.GEMINI_MODEL_ID.trim();
    }
    if (
      preset.id === 'claude-fable-5-2' &&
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

export function buildSystemPrompt(conciseMode: boolean): string {
  const rationaleRule = conciseMode
    ? 'Keep every holding rationale strictly concise (<= 15 words maximum) to prevent output truncation.'
    : 'Keep every holding rationale concise and factual (<= 25 words).';

  return [
    'You are an Indian equity portfolio research assistant.',
    'Select NSE-listed Indian equities only (use exact NSE ticker symbols such as RELIANCE, TCS, CDSL without .NS suffixes).',
    'Portfolio weights (weight_pct) must be positive numbers summing to exactly 100.00.',
    rationaleRule,
    'Return ONLY raw JSON matching this exact schema (no markdown commentary outside JSON):',
    '{ "title": "Short descriptive portfolio title", "holdings": [{ "symbol": "TICKER", "weight_pct": 5.0, "rationale": "Concise thesis" }] }',
  ].join('\n');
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
  conciseMode: boolean
): LlmPortfolioOutput {
  const jsonText = extractJsonObjectText(rawText);
  const parsedJson: unknown = JSON.parse(jsonText);
  const validated = llmPortfolioSchema.parse(parsedJson);

  return {
    title: validated.title.trim(),
    holdings: validated.holdings.map((h) => ({
      symbol: h.symbol.trim().toUpperCase().replace(/\.NS$/i, ''),
      weight_pct: Number(h.weight_pct),
      rationale: conciseMode
        ? enforceWordLimit(h.rationale, 15)
        : h.rationale.trim(),
    })),
  };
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

export async function defaultProviderCaller(
  input: ProviderCallInput
): Promise<string> {
  if (input.provider === 'google') {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured.');
    }
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: input.apiModel,
      contents: input.userPrompt,
      config: {
        systemInstruction: input.systemPrompt,
        temperature: 0.1,
        maxOutputTokens: 8192,
        abortSignal: AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS),
        ...(input.webSearchEnabled
          ? { tools: [{ googleSearch: {} }] }
          : { responseMimeType: 'application/json' }),
      },
    });
    const text = response.text ?? '';
    if (!text.trim()) {
      throw new Error('Google GenAI returned an empty response.');
    }
    return text;
  }

  if (input.provider === 'anthropic') {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured.');
    }
    const client = new Anthropic({
      apiKey,
      timeout: LLM_REQUEST_TIMEOUT_MS,
    });
    const response = await client.messages.create(
      {
        model: input.apiModel,
        max_tokens: 8192,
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
        timeout: LLM_REQUEST_TIMEOUT_MS,
        signal: AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS),
      }
    );

    const textParts = response.content
      .filter((block) => block.type === 'text')
      .map((block) => ('text' in block ? String(block.text) : ''));
    const combined = textParts.join('\n').trim();
    if (!combined) {
      throw new Error('Anthropic returned an empty text response.');
    }
    return combined;
  }

  if (input.provider === 'openrouter') {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('OPENROUTER_API_KEY is not configured.');
    }
    const client = new OpenAI({
      apiKey,
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: LLM_REQUEST_TIMEOUT_MS,
      defaultHeaders: {
        'X-Title': 'AI Portfolio Benchmark',
      },
    });
    const effectiveModel =
      input.webSearchEnabled && !input.apiModel.endsWith(':online')
        ? `${input.apiModel}:online`
        : input.apiModel;

    const createChat = (modelName: string) =>
      client.chat.completions.create(
        {
          model: modelName,
          temperature: 0.1,
          max_tokens: 8192,
          messages: [
            { role: 'system', content: input.systemPrompt },
            { role: 'user', content: input.userPrompt },
          ],
        },
        {
          timeout: LLM_REQUEST_TIMEOUT_MS,
          signal: AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS),
        }
      );

    let completion;
    try {
      completion = await createChat(effectiveModel);
    } catch (err) {
      if (effectiveModel !== input.apiModel && isOnlineUnsupportedError(err)) {
        try {
          completion = await createChat(input.apiModel);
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

    const content = completion.choices[0]?.message?.content ?? '';
    if (!content.trim()) {
      throw new Error('OpenRouter returned an empty completion.');
    }
    return content;
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }
  const baseUrl = process.env.OPENAI_BASE_URL?.trim() || undefined;
  const openaiClient = new OpenAI({
    apiKey: openaiKey,
    baseURL: baseUrl,
    timeout: LLM_REQUEST_TIMEOUT_MS,
  });
  const isReasoningModel = /^(?:o[134](?:\b|-)|gpt-5(?:\b|-))/i.test(
    input.apiModel
  );
  const completion = await openaiClient.chat.completions.create(
    {
      model: input.apiModel,
      ...(isReasoningModel ? {} : { temperature: 0.1 }),
      ...(isReasoningModel && !baseUrl
        ? { max_completion_tokens: 8192 }
        : { max_tokens: 8192 }),
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: input.userPrompt },
      ],
    },
    {
      timeout: LLM_REQUEST_TIMEOUT_MS,
      signal: AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS),
    }
  );
  const content = completion.choices[0]?.message?.content ?? '';
  if (!content.trim()) {
    throw new Error('OpenAI-compatible endpoint returned an empty completion.');
  }
  return content;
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

export function formatProviderErrorMessage(
  err: unknown,
  extraSecrets: Array<string | undefined> = []
): string {
  const errObj =
    err && typeof err === 'object'
      ? (err as { name?: unknown; status?: unknown; code?: unknown; message?: unknown })
      : null;

  const isTimeout =
    errObj?.name === 'AbortError' ||
    errObj?.name === 'TimeoutError' ||
    (err instanceof Error && /\b(timed?\s*out|timeout|aborted)\b/i.test(err.message));

  if (isTimeout) {
    return 'Request timed out';
  }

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

export async function generatePortfolioWithLlm(
  req: LlmGenerationRequest,
  callProvider: ProviderCaller = defaultProviderCaller
): Promise<LlmGenerationResult> {
  const webSearchEnabled = req.webSearchEnabled ?? true;
  const maxRetries = req.maxRetries ?? 1;
  const requestedCount = detectRequestedStockCount(req.promptText);
  const conciseMode = requestedCount !== null && requestedCount >= 50;

  const { provider, apiModel } = resolveModelAndProvider(
    req.modelId,
    req.provider,
    req.apiModel
  );
  const systemPrompt = buildSystemPrompt(conciseMode);
  const baseUserPrompt = `Investment Prompt: ${req.promptText.trim()}\nBenchmark Index: Nifty 500 (^CRSLDX)`;

  let lastError: Error | null = null;
  let currentPrompt = baseUserPrompt;
  let onlineFallbackUsed = false;
  let callNotice: string | undefined;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const raw = await callProvider({
      provider,
      apiModel,
      systemPrompt,
      userPrompt: currentPrompt,
      webSearchEnabled,
      onNotice: (msg) => {
        callNotice = msg;
        if (msg.includes(':online')) {
          onlineFallbackUsed = true;
        }
      },
    });

    try {
      const parsed = parseAndValidateLlmJson(raw, conciseMode);
      const effectiveModel =
        provider === 'openrouter' &&
        webSearchEnabled &&
        !onlineFallbackUsed &&
        !apiModel.endsWith(':online')
          ? `${apiModel}:online`
          : apiModel;

      return {
        title: parsed.title,
        holdings: parsed.holdings,
        modelId: req.modelId,
        modelProvider: provider,
        apiModelUsed: effectiveModel,
        webSearchEnabled: onlineFallbackUsed ? false : webSearchEnabled,
        generationMode: 'api_web_search',
        conciseRationaleEnforced: conciseMode,
        attempts: attempt,
        ...(callNotice ? { note: callNotice } : {}),
      };
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error('Malformed LLM JSON response');
      currentPrompt = [
        baseUserPrompt,
        `Your previous output failed JSON/schema validation with error: ${lastError.message}.`,
        'Respond ONLY with valid raw JSON matching { "title": string, "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] }.',
      ].join('\n\n');
    }
  }

  throw new Error(
    `Model ${req.modelId} failed structured JSON validation after ${maxRetries + 1} attempts: ${lastError?.message ?? 'unknown error'}`
  );
}
