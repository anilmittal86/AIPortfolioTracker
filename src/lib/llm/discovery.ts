import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import {
  PROVIDER_FALLBACK_MODELS,
  formatProviderLabel,
  type AvailableModelsResult,
  type LlmProvider,
  type ModelPreset,
} from '@/lib/llm/models';

const CACHE_TTL_MS = 5 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 4500;
const MAX_MODELS_PER_PROVIDER = 6;
const MAX_OPENROUTER_MODELS = 6;
const MIN_OUTPUT_TOKENS = 8192;

const NON_TEXT_OR_LOW_TIER_REGEX =
  /(embedding|imagen|veo|sora|tts|speech|native-audio|audio|whisper|transcribe|realtime|live|aqa|bisociate|robotics|computer-use|learnlm|customtools|nano-banana|-image\b|\bimage\b|video|flash-lite|-lite\b|-nano\b|-mini\b|haiku|gemma|moderation|rerank|guard|shield)/i;

const PREFERRED_OPENROUTER_SLUGS: readonly string[] = [
  'google/gemini-2.5-pro',
  'google/gemini-2.5-flash',
  'anthropic/claude-sonnet-4',
  'anthropic/claude-opus-4',
  'openai/gpt-4.1',
  'openai/o3',
  'openai/gpt-4o',
  'deepseek/deepseek-r1',
  'x-ai/grok-4',
];

export type EnvRecord = Record<string, string | undefined>;

export type ProviderModelFetcher = (env: EnvRecord) => Promise<ModelPreset[]>;

export type ProviderFetchers = Record<LlmProvider, ProviderModelFetcher>;

interface DiscoveryCacheEntry {
  fingerprint: string;
  expiresAt: number;
  result: AvailableModelsResult;
}

let cachedDiscovery: DiscoveryCacheEntry | null = null;

export function clearDiscoveryCache(): void {
  cachedDiscovery = null;
}

export function getConfiguredProviders(
  env: EnvRecord = process.env
): LlmProvider[] {
  const configured: LlmProvider[] = [];
  if (env.GEMINI_API_KEY?.trim()) configured.push('google');
  if (env.ANTHROPIC_API_KEY?.trim()) configured.push('anthropic');
  if (env.OPENROUTER_API_KEY?.trim()) configured.push('openrouter');
  if (env.OPENAI_API_KEY?.trim()) configured.push('openai');
  return configured;
}

function buildConfigFingerprint(env: EnvRecord): string {
  return [
    Boolean(env.GEMINI_API_KEY?.trim()),
    Boolean(env.ANTHROPIC_API_KEY?.trim()),
    Boolean(env.OPENROUTER_API_KEY?.trim()),
    Boolean(env.OPENAI_API_KEY?.trim()),
    env.GEMINI_MODEL_ID?.trim() ?? '',
    env.ANTHROPIC_MODEL_ID?.trim() ?? '',
    env.OPENAI_BASE_URL?.trim() ?? '',
  ].join('|');
}

function scoreGoogleModel(id: string, preferredId?: string): number {
  if (preferredId && id === preferredId) return 10_000;

  let score = 0;
  const verMatch = id.match(/^gemini-(\d+(?:\.\d+)?)/i);
  if (verMatch) {
    score += Number(verMatch[1]) * 1000;
  }

  if (/\bpro\b|-pro\b|-neon\b|-argon\b/i.test(id)) score += 30;
  else if (/flash-lite/i.test(id)) score += 10;
  else if (/flash/i.test(id)) score += 20;

  if (/-(?:preview|exp|experimental|latest)\b/i.test(id)) score -= 8;
  if (/-\d{3}$/.test(id) || /-\d{2}-\d{4}$/.test(id)) score -= 5;
  return score;
}

function scoreOpenAiModel(id: string): number {
  let score = 0;
  if (/^gpt-5/i.test(id)) score += 500;
  else if (/^o3\b|^o3-/i.test(id)) score += 450;
  else if (/^o4\b|^o4-/i.test(id)) score += 420;
  else if (/^gpt-4\.1/i.test(id)) score += 380;
  else if (/^gpt-4o/i.test(id)) score += 320;
  else if (/^chatgpt-4o/i.test(id)) score += 300;
  else if (/^o1\b|^o1-/i.test(id)) score += 260;

  if (/-nano\b/i.test(id)) score -= 25;
  else if (/-mini\b/i.test(id)) score -= 12;
  if (/-\d{4}-\d{2}-\d{2}$/.test(id)) score -= 20;
  return score;
}

function dedupePresets(items: ModelPreset[]): ModelPreset[] {
  const seen = new Set<string>();
  const out: ModelPreset[] = [];
  for (const item of items) {
    const key = `${item.provider}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export interface GoogleRawModel {
  name?: string;
  displayName?: string;
  supportedActions?: string[];
  outputTokenLimit?: number;
}

export interface AnthropicRawModel {
  id: string;
  display_name?: string;
  created_at: string;
  deprecated_at?: string | null;
  lifecycle?: string;
  line?: string | null;
  max_tokens?: number | null;
  capabilities?: {
    structured_outputs?: { supported?: boolean };
    server_tools?: { web_search?: { supported?: boolean } };
  } | null;
}

export function selectGoogleModels(
  rawModels: Iterable<GoogleRawModel>,
  preferredId?: string
): ModelPreset[] {
  const collected: ModelPreset[] = [];
  for (const m of rawModels) {
    const id = (m.name ?? '').replace(/^models\//, '').trim();
    const displayName = m.displayName?.trim() || id;
    if (!id) continue;
    const isEnvPinned = Boolean(preferredId && id === preferredId);
    if (!isEnvPinned) {
      if (!/^gemini-/i.test(id)) continue;
      if (
        Array.isArray(m.supportedActions) &&
        m.supportedActions.length > 0 &&
        !m.supportedActions.includes('generateContent')
      ) {
        continue;
      }
      if (
        typeof m.outputTokenLimit === 'number' &&
        m.outputTokenLimit < MIN_OUTPUT_TOKENS
      ) {
        continue;
      }
      if (
        NON_TEXT_OR_LOW_TIER_REGEX.test(id) ||
        NON_TEXT_OR_LOW_TIER_REGEX.test(displayName)
      ) {
        continue;
      }
    }
    collected.push({
      id,
      label: displayName,
      provider: 'google',
      apiModel: id,
    });
  }

  if (preferredId && !collected.some((m) => m.id === preferredId)) {
    collected.unshift({
      id: preferredId,
      label: preferredId,
      provider: 'google',
      apiModel: preferredId,
    });
  }

  const sorted = dedupePresets(collected).sort(
    (a, b) =>
      scoreGoogleModel(b.id, preferredId) -
        scoreGoogleModel(a.id, preferredId) || a.id.localeCompare(b.id)
  );

  return sorted.slice(0, MAX_MODELS_PER_PROVIDER);
}

export async function fetchGoogleModels(
  env: EnvRecord = process.env
): Promise<ModelPreset[]> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return [];

  const preferredId = env.GEMINI_MODEL_ID?.trim() || undefined;
  const ai = new GoogleGenAI({ apiKey });
  const pager = await ai.models.list({
    config: {
      pageSize: 100,
      abortSignal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    },
  });

  const rows: GoogleRawModel[] = [];
  for await (const m of pager) {
    rows.push(m);
  }
  return selectGoogleModels(rows, preferredId);
}

export function selectAnthropicModels(
  rawModels: readonly AnthropicRawModel[],
  preferredId?: string
): ModelPreset[] {
  const items = rawModels
    .filter((m) => {
      if (!m.id.startsWith('claude')) return false;
      const isEnvPinned = Boolean(preferredId && m.id === preferredId);
      if (isEnvPinned) return true;
      if (
        m.deprecated_at ||
        m.lifecycle === 'deprecated' ||
        m.lifecycle === 'retired'
      ) {
        return false;
      }
      if (typeof m.max_tokens === 'number' && m.max_tokens < MIN_OUTPUT_TOKENS) {
        return false;
      }
      if (m.capabilities) {
        if (m.capabilities.structured_outputs?.supported === false) return false;
        if (m.capabilities.server_tools?.web_search?.supported === false) {
          return false;
        }
      }
      if (
        m.line === 'haiku' ||
        /^claude-3(?:\.|-|$)/i.test(m.id) ||
        NON_TEXT_OR_LOW_TIER_REGEX.test(m.id)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (preferredId && a.id === preferredId) return -1;
      if (preferredId && b.id === preferredId) return 1;
      return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
    })
    .map(
      (m): ModelPreset => ({
        id: m.id,
        label: m.display_name?.trim() || m.id,
        provider: 'anthropic',
        apiModel: m.id,
      })
    );

  if (preferredId && !items.some((m) => m.id === preferredId)) {
    items.unshift({
      id: preferredId,
      label: preferredId,
      provider: 'anthropic',
      apiModel: preferredId,
    });
  }

  return dedupePresets(items).slice(0, MAX_MODELS_PER_PROVIDER);
}

export async function fetchAnthropicModels(
  env: EnvRecord = process.env
): Promise<ModelPreset[]> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return [];

  const preferredId = env.ANTHROPIC_MODEL_ID?.trim() || undefined;
  const client = new Anthropic({ apiKey });
  const page = await client.models.list(
    { limit: 50 },
    { timeout: LOOKUP_TIMEOUT_MS }
  );

  return selectAnthropicModels(page.data, preferredId);
}

export async function fetchOpenRouterModels(
  env: EnvRecord = process.env
): Promise<ModelPreset[]> {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return [];

  const res = await fetch('https://openrouter.ai/api/v1/models', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`OpenRouter HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    data?: Array<{
      id?: string;
      name?: string;
      architecture?: {
        modality?: string;
        output_modalities?: string[];
      };
      supported_parameters?: string[];
      top_provider?: {
        max_completion_tokens?: number | null;
      };
    }>;
  };
  const rows = Array.isArray(payload.data) ? payload.data : [];

  const textModels = rows.filter((row) => {
    if (!row.id || row.id.includes(':')) return false;
    const modality = row.architecture?.modality;
    if (modality && !modality.includes('->text')) return false;
    const outModalities = row.architecture?.output_modalities;
    if (
      Array.isArray(outModalities) &&
      (!outModalities.includes('text') ||
        outModalities.some((m) => m !== 'text'))
    ) {
      return false;
    }
    if (
      typeof row.top_provider?.max_completion_tokens === 'number' &&
      row.top_provider.max_completion_tokens < MIN_OUTPUT_TOKENS
    ) {
      return false;
    }
    if (
      Array.isArray(row.supported_parameters) &&
      row.supported_parameters.length > 0 &&
      !row.supported_parameters.some(
        (p) =>
          p === 'structured_outputs' ||
          p === 'response_format' ||
          p === 'tools'
      )
    ) {
      return false;
    }
    if (
      NON_TEXT_OR_LOW_TIER_REGEX.test(row.id) ||
      /(?:^|[-_/])(?:1b|3b|7b|8b|14b|free|codex)\b/i.test(row.id)
    ) {
      return false;
    }
    return true;
  });

  const byId = new Map<string, { id: string; name?: string }>();
  for (const r of textModels) {
    if (r.id) byId.set(r.id, { id: r.id, name: r.name });
  }

  const selected: ModelPreset[] = [];
  const toOpenRouterPreset = (id: string, name?: string): ModelPreset => {
    const cleanName = (name ?? id).replace(/\s*\(OpenRouter\)$/i, '').trim();
    return {
      id,
      label: `${cleanName} (OpenRouter)`,
      provider: 'openrouter',
      apiModel: id,
    };
  };

  for (const slug of PREFERRED_OPENROUTER_SLUGS) {
    const hit = byId.get(slug);
    if (hit) {
      selected.push(toOpenRouterPreset(hit.id, hit.name));
    }
  }

  const flagshipRegex =
    /^(?:google\/gemini-(?:2\.5|3|4)|anthropic\/claude-(?:sonnet|opus|fable|mythos)-4|openai\/(?:gpt-5|gpt-4\.1|gpt-4o|o3|o4)|deepseek\/deepseek-r1|x-ai\/grok-[34])/i;
  for (const row of textModels) {
    if (!row.id || !flagshipRegex.test(row.id)) continue;
    selected.push(toOpenRouterPreset(row.id, row.name));
  }

  return dedupePresets(selected).slice(0, MAX_OPENROUTER_MODELS);
}

export function selectOpenAiModels(
  rawIds: readonly string[],
  hasCustomBaseUrl: boolean
): ModelPreset[] {
  let filtered: string[];
  if (hasCustomBaseUrl) {
    filtered = rawIds.filter(
      (id) =>
        !NON_TEXT_OR_LOW_TIER_REGEX.test(id) &&
        !/(?:^|[-_/])(?:1b|3b|7b|8b|14b)\b/i.test(id)
    );
  } else {
    const chatIds = rawIds.filter(
      (id) =>
        /^(?:gpt-5|gpt-4\.1|gpt-4o|o1|o3|o4)(?:$|-)/i.test(id) &&
        !NON_TEXT_OR_LOW_TIER_REGEX.test(id) &&
        !/search|codex|instruct/i.test(id)
    );
    const nonDated = chatIds.filter((id) => !/-\d{4}-\d{2}-\d{2}$/.test(id));
    filtered = nonDated.length > 0 ? nonDated : chatIds;
    filtered.sort(
      (a, b) => scoreOpenAiModel(b) - scoreOpenAiModel(a) || a.localeCompare(b)
    );
  }

  return dedupePresets(
    filtered.map((id) => ({
      id,
      label: id,
      provider: 'openai' as const,
      apiModel: id,
    }))
  ).slice(0, MAX_MODELS_PER_PROVIDER);
}

export async function fetchOpenAiModels(
  env: EnvRecord = process.env
): Promise<ModelPreset[]> {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) return [];

  const baseURL = env.OPENAI_BASE_URL?.trim() || undefined;
  const client = new OpenAI({
    apiKey,
    baseURL,
    timeout: LOOKUP_TIMEOUT_MS,
  });
  const page = await client.models.list();
  const rawIds = page.data.map((m) => m.id).filter(Boolean);
  return selectOpenAiModels(rawIds, Boolean(baseURL));
}

const DEFAULT_FETCHERS: ProviderFetchers = {
  google: fetchGoogleModels,
  anthropic: fetchAnthropicModels,
  openrouter: fetchOpenRouterModels,
  openai: fetchOpenAiModels,
};

function getProviderFallback(
  provider: LlmProvider,
  env: EnvRecord
): ModelPreset[] {
  const base = [...PROVIDER_FALLBACK_MODELS[provider]];
  if (provider === 'google' && env.GEMINI_MODEL_ID?.trim()) {
    const id = env.GEMINI_MODEL_ID.trim();
    if (!base.some((m) => m.id === id)) {
      base.unshift({ id, label: id, provider: 'google', apiModel: id });
    }
  }
  if (provider === 'anthropic' && env.ANTHROPIC_MODEL_ID?.trim()) {
    const id = env.ANTHROPIC_MODEL_ID.trim();
    if (!base.some((m) => m.id === id)) {
      base.unshift({ id, label: id, provider: 'anthropic', apiModel: id });
    }
  }
  return base;
}

export async function discoverAvailableModels(options?: {
  env?: EnvRecord;
  forceRefresh?: boolean;
  fetchers?: Partial<ProviderFetchers>;
}): Promise<AvailableModelsResult> {
  const env = options?.env ?? process.env;
  const useCache = !options?.env && !options?.fetchers;
  const fingerprint = buildConfigFingerprint(env);
  const now = Date.now();

  if (
    useCache &&
    !options?.forceRefresh &&
    cachedDiscovery &&
    cachedDiscovery.fingerprint === fingerprint &&
    cachedDiscovery.expiresAt > now
  ) {
    return cachedDiscovery.result;
  }

  const configuredProviders = getConfiguredProviders(env);
  if (configuredProviders.length === 0) {
    const empty: AvailableModelsResult = {
      models: [],
      configuredProviders: [],
      warnings: [],
    };
    if (useCache) {
      cachedDiscovery = {
        fingerprint,
        expiresAt: now + CACHE_TTL_MS,
        result: empty,
      };
    }
    return empty;
  }

  const fetchers: ProviderFetchers = {
    ...DEFAULT_FETCHERS,
    ...(options?.fetchers ?? {}),
  };

  const warnings: string[] = [];
  const perProvider = await Promise.all(
    configuredProviders.map(async (provider): Promise<ModelPreset[]> => {
      try {
        const live = await fetchers[provider](env);
        if (live.length > 0) return live;
        warnings.push(
          `${formatProviderLabel(provider)} returned no matching chat models; showing defaults.`
        );
        return getProviderFallback(provider, env);
      } catch {
        warnings.push(
          `${formatProviderLabel(provider)} model lookup failed; showing defaults.`
        );
        return getProviderFallback(provider, env);
      }
    })
  );

  const models = dedupePresets(perProvider.flat());
  const result: AvailableModelsResult = {
    models,
    configuredProviders,
    warnings,
  };

  if (useCache) {
    cachedDiscovery = {
      fingerprint,
      expiresAt: now + CACHE_TTL_MS,
      result,
    };
  }

  return result;
}
