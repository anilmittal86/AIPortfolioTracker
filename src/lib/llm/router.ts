import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { z } from 'zod';

export type LlmProvider = 'google' | 'anthropic' | 'openrouter' | 'openai';

export interface ModelPreset {
  id: string;
  label: string;
  provider: LlmProvider;
  apiModel: string;
}

export const MODEL_PRESETS: readonly ModelPreset[] = [
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    provider: 'google',
    apiModel: 'gemini-2.5-pro',
  },
  {
    id: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    provider: 'anthropic',
    apiModel: 'claude-sonnet-4-5-20250929',
  },
  {
    id: 'google/gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (OpenRouter)',
    provider: 'openrouter',
    apiModel: 'google/gemini-2.5-flash',
  },
  {
    id: 'anthropic/claude-sonnet-4',
    label: 'Claude Sonnet 4 (OpenRouter)',
    provider: 'openrouter',
    apiModel: 'anthropic/claude-sonnet-4',
  },
  {
    id: 'openai/gpt-4.1',
    label: 'GPT-4.1 (OpenRouter)',
    provider: 'openrouter',
    apiModel: 'openai/gpt-4.1',
  },
] as const;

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

export interface LlmGenerationRequest {
  promptText: string;
  targetUniverse: string;
  modelId: string;
  provider?: LlmProvider;
  webSearchEnabled?: boolean;
  screenerCsvText?: string;
  maxRetries?: number;
}

export interface LlmGenerationResult {
  title: string;
  holdings: LlmHoldingOutput[];
  modelId: string;
  modelProvider: LlmProvider;
  apiModelUsed: string;
  webSearchEnabled: boolean;
  generationMode: 'api_web_search' | 'api_grounded_csv';
  screenerDatasetHash: string | null;
  conciseRationaleEnforced: boolean;
  attempts: number;
  rawResponsePreview: string;
}

export interface ProviderCallInput {
  provider: LlmProvider;
  apiModel: string;
  systemPrompt: string;
  userPrompt: string;
  webSearchEnabled: boolean;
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
  explicitProvider?: LlmProvider
): { provider: LlmProvider; apiModel: string } {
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

export function buildUserPrompt(params: {
  promptText: string;
  targetUniverse: string;
  screenerCsvText?: string;
}): { userPrompt: string; screenerHash: string | null } {
  const parts = [
    `Investment Prompt: ${params.promptText}`,
    `Target NSE Universe: ${params.targetUniverse}`,
  ];

  let screenerHash: string | null = null;
  if (params.screenerCsvText && params.screenerCsvText.trim().length > 0) {
    const trimmedCsv = params.screenerCsvText.trim();
    screenerHash = crypto.createHash('sha256').update(trimmedCsv).digest('hex');
    const boundedCsv =
      trimmedCsv.length > 48_000
        ? `${trimmedCsv.slice(0, 48_000)}\n... [truncated]`
        : trimmedCsv;
    parts.push(
      `Grounded Screener Dataset (SHA-256: ${screenerHash}):\nSelect ONLY from symbols present in this screener dataset when possible.\n\`\`\`csv\n${boundedCsv}\n\`\`\``
    );
  }

  return { userPrompt: parts.join('\n\n'), screenerHash };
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
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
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
    });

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
      defaultHeaders: {
        'X-Title': 'AI Portfolio Benchmark',
      },
    });
    const effectiveModel =
      input.webSearchEnabled && !input.apiModel.endsWith(':online')
        ? `${input.apiModel}:online`
        : input.apiModel;

    const completion = await client.chat.completions.create({
      model: effectiveModel,
      temperature: 0.1,
      max_tokens: 8192,
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: input.userPrompt },
      ],
    });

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
  const openaiClient = new OpenAI({
    apiKey: openaiKey,
    baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
  });
  const completion = await openaiClient.chat.completions.create({
    model: input.apiModel,
    temperature: 0.1,
    max_tokens: 8192,
    messages: [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userPrompt },
    ],
  });
  const content = completion.choices[0]?.message?.content ?? '';
  if (!content.trim()) {
    throw new Error('OpenAI-compatible endpoint returned an empty completion.');
  }
  return content;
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
    req.provider
  );
  const systemPrompt = buildSystemPrompt(conciseMode);
  const { userPrompt, screenerHash } = buildUserPrompt({
    promptText: req.promptText,
    targetUniverse: req.targetUniverse,
    screenerCsvText: req.screenerCsvText,
  });

  let lastRaw = '';
  let lastError: Error | null = null;
  let currentPrompt = userPrompt;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    lastRaw = await callProvider({
      provider,
      apiModel,
      systemPrompt,
      userPrompt: currentPrompt,
      webSearchEnabled,
    });

    try {
      const parsed = parseAndValidateLlmJson(lastRaw, conciseMode);
      const effectiveModel =
        provider === 'openrouter' &&
        webSearchEnabled &&
        !apiModel.endsWith(':online')
          ? `${apiModel}:online`
          : apiModel;

      return {
        title: parsed.title,
        holdings: parsed.holdings,
        modelId: req.modelId,
        modelProvider: provider,
        apiModelUsed: effectiveModel,
        webSearchEnabled,
        generationMode: screenerHash ? 'api_grounded_csv' : 'api_web_search',
        screenerDatasetHash: screenerHash,
        conciseRationaleEnforced: conciseMode,
        attempts: attempt,
        rawResponsePreview: lastRaw.slice(0, 600),
      };
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error('Malformed LLM JSON response');
      currentPrompt = [
        userPrompt,
        `Your previous output failed JSON/schema validation with error: ${lastError.message}.`,
        'Respond ONLY with valid raw JSON matching { "title": string, "holdings": [{ "symbol": string, "weight_pct": number, "rationale": string }] }.',
      ].join('\n\n');
    }
  }

  throw new Error(
    `Model ${req.modelId} failed structured JSON validation after ${maxRetries + 1} attempts: ${lastError?.message ?? 'unknown error'}`
  );
}
