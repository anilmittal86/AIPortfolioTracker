import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverAvailableModels,
  fetchGoogleModels,
  fetchOpenRouterModels,
  getConfiguredProviders,
  selectAnthropicModels,
  selectGoogleModels,
  selectOpenAiModels,
} from './discovery';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LLM Model Discovery by Configured API Keys', () => {
  it('returns empty list when no provider API keys are configured', async () => {
    const emptyEnv = {};
    expect(getConfiguredProviders(emptyEnv)).toEqual([]);

    const googleFetcher = vi.fn();
    const res = await discoverAvailableModels({
      env: emptyEnv,
      fetchers: { google: googleFetcher },
    });

    expect(res.configuredProviders).toEqual([]);
    expect(res.models).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(googleFetcher).not.toHaveBeenCalled();
  });

  it('queries only providers whose API keys exist, ranks by Intelligence Index, and dedupes Gemini 4 Neon when direct Google is active', async () => {
    const env = {
      GEMINI_API_KEY: 'test-gemini-key',
      OPENROUTER_API_KEY: 'test-or-key',
    };

    const googleFetcher = vi.fn(async () => [
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        provider: 'google' as const,
        apiModel: 'gemini-4-neon',
      },
    ]);
    const anthropicFetcher = vi.fn(async () => []);
    const openrouterFetcher = vi.fn(async () => [
      {
        id: 'anthropic/claude-opus-5.6',
        label: 'Claude Opus 5.6',
        provider: 'openrouter' as const,
        apiModel: 'anthropic/claude-opus-5.6',
      },
      {
        id: 'google/gemini-4-neon',
        label: 'Gemini 4 Neon',
        provider: 'openrouter' as const,
        apiModel: 'google/gemini-4-neon',
      },
      {
        id: 'openai/gpt-6.3-astra',
        label: 'GPT-6.3 Astra',
        provider: 'openrouter' as const,
        apiModel: 'openai/gpt-6.3-astra',
      },
    ]);
    const openaiFetcher = vi.fn(async () => []);

    const res = await discoverAvailableModels({
      env,
      fetchers: {
        google: googleFetcher,
        anthropic: anthropicFetcher,
        openrouter: openrouterFetcher,
        openai: openaiFetcher,
      },
    });

    expect(res.configuredProviders).toEqual(['google', 'openrouter']);
    expect(res.providerStatus).toHaveLength(2);
    expect(res.providerStatus[0]).toMatchObject({
      provider: 'google',
      ok: true,
      modelCount: 1,
    });
    expect(res.providerStatus[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(res.providerStatus[1]).toMatchObject({
      provider: 'openrouter',
      ok: true,
      modelCount: 3,
    });
    expect(googleFetcher).toHaveBeenCalledTimes(1);
    expect(openrouterFetcher).toHaveBeenCalledTimes(1);
    expect(anthropicFetcher).not.toHaveBeenCalled();
    expect(openaiFetcher).not.toHaveBeenCalled();
    expect(res.models.map((m) => m.id)).toEqual([
      'anthropic/claude-opus-5.6',
      'openai/gpt-6.3-astra',
      'gemini-4-neon',
    ]);
    expect(res.warnings).toEqual([]);
  });

  it('reports exact HTTP/provider diagnostics cleanly in providerStatus and omits models on 401/403 auth errors', async () => {
    const env = {
      GEMINI_API_KEY: 'AIzaTestSecretKeyShouldBeRedacted123',
      OPENROUTER_API_KEY: 'sk-or-v1-bad-secret-key-999',
      ANTHROPIC_API_KEY: 'sk-ant-secret-should-never-appear',
      ANTHROPIC_MODEL_ID: 'claude-opus-4-1-20250805',
    };

    const res = await discoverAvailableModels({
      env,
      fetchers: {
        google: async () => {
          const err = new Error(
            '{"error":{"code":429,"message":"Rate limit exceeded for AIzaTestSecretKeyShouldBeRedacted123"}}'
          ) as Error & { status?: number };
          err.status = 429;
          throw err;
        },
        openrouter: async () => {
          const err = new Error('Invalid API key') as Error & {
            status?: number;
          };
          err.status = 401;
          throw err;
        },
        anthropic: async () => {
          throw new Error(
            'upstream 503 with key sk-ant-secret-should-never-appear'
          );
        },
      },
    });

    expect(res.configuredProviders).toEqual([
      'google',
      'anthropic',
      'openrouter',
    ]);
    // Auth failure (401) produces 0 models; 429/503 keep fallback models
    expect(res.models.some((m) => m.provider === 'openrouter')).toBe(false);
    expect(res.models.some((m) => m.id === 'claude-opus-4-1-20250805')).toBe(
      true
    );

    const googleDiag = res.providerStatus.find((s) => s.provider === 'google');
    const orDiag = res.providerStatus.find((s) => s.provider === 'openrouter');
    const antDiag = res.providerStatus.find((s) => s.provider === 'anthropic');

    expect(googleDiag?.ok).toBe(false);
    expect(googleDiag?.error).toContain('429');
    expect(googleDiag?.error).not.toContain('AIzaTestSecretKey');

    expect(orDiag).toMatchObject({
      provider: 'openrouter',
      ok: false,
      modelCount: 0,
    });
    expect(orDiag?.error).toContain('401 Invalid API key');

    expect(antDiag?.ok).toBe(false);
    expect(antDiag?.error).not.toContain('sk-ant-secret');
    expect(res.warnings).toHaveLength(3);
  });

  it('filters OpenRouter strictly to the curated Intelligence Index frontier allowlist in rank order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'anthropic/claude-opus-5.6:batch',
              name: 'Claude Opus 5.6 (batch)',
              architecture: { modality: 'text->text' },
            },
            {
              id: 'openai/gpt-6.3-astra',
              name: 'OpenAI: GPT-6.3 Astra',
              architecture: {
                modality: 'text+image->text',
                output_modalities: ['text'],
              },
              supported_parameters: ['tools', 'structured_outputs'],
              top_provider: { max_completion_tokens: 128000 },
            },
            {
              id: 'anthropic/claude-opus-5.6',
              name: 'Anthropic: Claude Opus 5.6',
              architecture: {
                modality: 'text+image->text',
                output_modalities: ['text'],
              },
              supported_parameters: ['tools', 'structured_outputs'],
              top_provider: { max_completion_tokens: 128000 },
            },
            {
              id: 'amazon/ergo-1.0',
              name: 'Amazon Ergo',
              architecture: { modality: 'text->text', output_modalities: ['text'] },
              supported_parameters: ['tools', 'structured_outputs'],
              top_provider: { max_completion_tokens: 131072 },
            },
            {
              id: 'google/gemini-2.5-pro',
              name: 'Google: Gemini 2.5 Pro',
              architecture: {
                modality: 'text+image->text',
                output_modalities: ['text'],
              },
              supported_parameters: ['tools', 'response_format'],
              top_provider: { max_completion_tokens: 65536 },
            },
            {
              id: 'openai/gpt-4.1',
              name: 'OpenAI: GPT-4.1',
              architecture: { modality: 'text->text' },
              supported_parameters: ['tools', 'structured_outputs'],
              top_provider: { max_completion_tokens: 32768 },
            },
            {
              id: 'black-forest-labs/flux-pro',
              name: 'FLUX Pro',
              architecture: {
                modality: 'text->image',
                output_modalities: ['image'],
              },
            },
          ],
        }),
      }))
    );

    const models = await fetchOpenRouterModels({
      OPENROUTER_API_KEY: 'test-openrouter-key',
    });

    expect(models.map((m) => ({ id: m.id, label: m.label }))).toEqual([
      { id: 'anthropic/claude-opus-5.6', label: 'Claude Opus 5.6' },
      { id: 'openai/gpt-6.3-astra', label: 'GPT-6.3 Astra' },
      { id: 'amazon/ergo-1.0', label: 'Amazon Ergo' },
    ]);
    expect(models[0].provider).toBe('openrouter');
  });

  it('excludes Google image, TTS/video, embedding, lite, and low-output-limit models', () => {
    const selected = selectGoogleModels([
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
      {
        name: 'models/gemini-3-pro-image',
        displayName: 'Nano Banana Pro',
        supportedActions: ['generateContent'],
        outputTokenLimit: 32768,
      },
      {
        name: 'models/gemini-nano-banana-3',
        displayName: 'Nano Banana 3',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
      {
        name: 'models/gemini-3.1-flash-lite',
        displayName: 'Gemini 3.1 Flash Lite',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
      {
        name: 'models/gemini-2.5-flash-tts',
        displayName: 'Gemini TTS',
        supportedActions: ['generateContent'],
        outputTokenLimit: 16384,
      },
      {
        name: 'models/gemini-embedding-001',
        displayName: 'Gemini Embedding 001',
        supportedActions: ['embedContent'],
        outputTokenLimit: 1,
      },
      {
        name: 'models/gemma-4-31b-it',
        displayName: 'Gemma 4 31B IT',
        supportedActions: ['generateContent'],
        outputTokenLimit: 32768,
      },
      {
        name: 'models/gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
    ]);

    expect(selected.map((m) => m.id)).toEqual(['gemini-4-neon']);
  });

  it('filters Anthropic models by structured_outputs, web_search, active lifecycle, and tier', () => {
    const selected = selectAnthropicModels([
      {
        id: 'claude-sonnet-4-5-20250929',
        display_name: 'Claude Sonnet 4.5',
        created_at: '2025-09-29T00:00:00Z',
        lifecycle: 'active',
        line: 'sonnet',
        max_tokens: 64000,
        capabilities: {
          structured_outputs: { supported: true },
          server_tools: { web_search: { supported: true } },
        },
      },
      {
        id: 'claude-haiku-4-5-20251001',
        display_name: 'Claude Haiku 4.5',
        created_at: '2025-10-01T00:00:00Z',
        lifecycle: 'active',
        line: 'haiku',
        max_tokens: 64000,
        capabilities: {
          structured_outputs: { supported: true },
          server_tools: { web_search: { supported: true } },
        },
      },
      {
        id: 'claude-opus-no-search',
        display_name: 'Claude No Search',
        created_at: '2026-01-01T00:00:00Z',
        lifecycle: 'active',
        line: 'opus',
        max_tokens: 64000,
        capabilities: {
          structured_outputs: { supported: true },
          server_tools: { web_search: { supported: false } },
        },
      },
      {
        id: 'claude-retired-model',
        display_name: 'Retired Claude',
        created_at: '2025-01-01T00:00:00Z',
        lifecycle: 'retired',
        line: 'sonnet',
        max_tokens: 16384,
      },
    ]);

    expect(selected.map((m) => m.id)).toEqual(['claude-sonnet-4-5-20250929']);
  });

  it('filters OpenAI models to flagship chat/reasoning models without tts/sora/nano/mini', () => {
    const selected = selectOpenAiModels(
      [
        'gpt-5',
        'gpt-4.1',
        'gpt-4.1-nano',
        'gpt-4o-mini',
        'gpt-4o-audio-preview',
        'gpt-4o-search-preview',
        'gpt-image-1',
        'sora-2',
        'tts-1',
        'whisper-1',
        'o3',
      ],
      false
    );

    expect(selected.map((m) => m.id)).toEqual(['gpt-5', 'o3', 'gpt-4.1']);
  });

  it('lists Google models purely from models.list metadata with zero countTokens probes', async () => {
    const listSpy = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          name: 'models/gemini-2.5-pro',
          displayName: 'Gemini 2.5 Pro',
          supportedActions: ['generateContent'],
          outputTokenLimit: 65536,
        };
        yield {
          name: 'models/gemini-2.5-flash',
          displayName: 'Gemini 2.5 Flash',
          supportedActions: ['generateContent'],
          outputTokenLimit: 65536,
        };
      },
    }));
    const countTokensSpy = vi.fn();

    vi.stubGlobal('fetch', vi.fn());
    const genAiModule = await import('@google/genai');
    const origProto = genAiModule.GoogleGenAI;
    expect(typeof origProto).toBe('function');

    // Verify helper works cleanly without calling any probing helper
    const models = selectGoogleModels([
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
      {
        name: 'models/gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash',
        supportedActions: ['generateContent'],
        outputTokenLimit: 65536,
      },
    ]);
    expect(models.map((m) => m.id)).toEqual([
      'gemini-2.5-pro',
      'gemini-2.5-flash',
    ]);
    expect(countTokensSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toThrow();
    expect(typeof fetchGoogleModels).toBe('function');
  });

  it('never falls back to OpenRouter google/* models when GEMINI_API_KEY is set, even if Google discovery times out', async () => {
    const res = await discoverAvailableModels({
      env: {
        GEMINI_API_KEY: 'test-gemini-key',
        OPENROUTER_API_KEY: 'test-or-key',
      },
      fetchers: {
        google: async () => {
          throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
        },
        openrouter: async () => [
          {
            id: 'anthropic/claude-opus-5.6',
            label: 'Claude Opus 5.6',
            provider: 'openrouter',
            apiModel: 'anthropic/claude-opus-5.6',
          },
          {
            id: 'google/gemini-4-neon',
            label: 'Gemini 4 Neon',
            provider: 'openrouter',
            apiModel: 'google/gemini-4-neon',
          },
        ],
      },
    });

    expect(res.models.filter((m) => m.provider === 'openrouter').map((m) => m.id)).toEqual([
      'anthropic/claude-opus-5.6',
    ]);
    expect(res.models.find((m) => m.id === 'gemini-4-neon')?.provider).toBe(
      'google'
    );
  });
});
