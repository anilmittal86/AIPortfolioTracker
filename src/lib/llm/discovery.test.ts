import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverAvailableModels,
  fetchOpenRouterModels,
  getConfiguredProviders,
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
              architecture: { modality: 'text+image->text' },
            },
            {
              id: 'google/gemini-2.5-pro',
              name: 'Google: Gemini 2.5 Pro',
              architecture: { modality: 'text+image->text' },
            },
            {
              id: 'black-forest-labs/flux-pro',
              name: 'FLUX Pro',
              architecture: { modality: 'text->image' },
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
});
