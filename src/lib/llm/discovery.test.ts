import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverAvailableModels,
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

  it('queries only providers whose API keys exist and returns their live models', async () => {
    const env = {
      GEMINI_API_KEY: 'test-gemini-key',
      OPENROUTER_API_KEY: 'test-or-key',
    };

    const googleFetcher = vi.fn(async () => [
      {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        provider: 'google' as const,
        apiModel: 'gemini-2.5-pro',
      },
    ]);
    const anthropicFetcher = vi.fn(async () => []);
    const openrouterFetcher = vi.fn(async () => [
      {
        id: 'anthropic/claude-sonnet-4',
        label: 'Claude Sonnet 4 (OpenRouter)',
        provider: 'openrouter' as const,
        apiModel: 'anthropic/claude-sonnet-4',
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
    expect(googleFetcher).toHaveBeenCalledTimes(1);
    expect(openrouterFetcher).toHaveBeenCalledTimes(1);
    expect(anthropicFetcher).not.toHaveBeenCalled();
    expect(openaiFetcher).not.toHaveBeenCalled();
    expect(res.models.map((m) => m.id)).toEqual([
      'gemini-2.5-pro',
      'anthropic/claude-sonnet-4',
    ]);
    expect(res.warnings).toEqual([]);
  });

  it('falls back safely with a non-secret warning when a configured provider fails lookup', async () => {
    const env = {
      ANTHROPIC_API_KEY: 'sk-ant-secret-should-never-appear',
      ANTHROPIC_MODEL_ID: 'claude-opus-4-1-20250805',
    };

    const res = await discoverAvailableModels({
      env,
      fetchers: {
        anthropic: async () => {
          throw new Error('upstream 503 with key sk-ant-secret-should-never-appear');
        },
      },
    });

    expect(res.configuredProviders).toEqual(['anthropic']);
    expect(res.models[0].id).toBe('claude-opus-4-1-20250805');
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('Anthropic');
    expect(res.warnings[0]).not.toContain('sk-ant-secret');
  });

  it('filters and curates OpenRouter text models from live catalog without variant bloat', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'openai/gpt-4.1:free',
              name: 'GPT-4.1 Free',
              architecture: { modality: 'text->text' },
            },
            {
              id: 'openai/gpt-4.1',
              name: 'OpenAI: GPT-4.1',
              architecture: {
                modality: 'text+image->text',
                output_modalities: ['text'],
              },
              supported_parameters: ['tools', 'structured_outputs'],
              top_provider: { max_completion_tokens: 32768 },
            },
            {
              id: 'openai/gpt-4.1-nano',
              name: 'OpenAI: GPT-4.1 Nano',
              architecture: { modality: 'text->text' },
              supported_parameters: ['tools', 'structured_outputs'],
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
              id: 'google/gemini-2.5-flash-lite',
              name: 'Google: Gemini 2.5 Flash Lite',
              architecture: { modality: 'text->text' },
              supported_parameters: ['response_format'],
            },
            {
              id: 'meta-llama/llama-3.2-3b-instruct',
              name: 'Llama 3.2 3B',
              architecture: { modality: 'text->text' },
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

    expect(models.map((m) => m.id)).toEqual([
      'google/gemini-2.5-pro',
      'openai/gpt-4.1',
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

    expect(selected.map((m) => m.id)).toEqual([
      'gemini-4-neon',
      'gemini-2.5-pro',
    ]);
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
});
