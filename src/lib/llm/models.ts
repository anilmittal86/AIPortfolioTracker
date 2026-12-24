export type LlmProvider = 'google' | 'anthropic' | 'openrouter' | 'openai';

export interface ModelPreset {
  id: string;
  label: string;
  provider: LlmProvider;
  apiModel: string;
}

export interface ProviderHealthStatus {
  provider: LlmProvider;
  ok: boolean;
  modelCount: number;
  latencyMs: number;
  error?: string;
}

export interface AvailableModelsResult {
  models: ModelPreset[];
  configuredProviders: LlmProvider[];
  providerStatus: ProviderHealthStatus[];
  warnings: string[];
}

export function formatProviderLabel(provider: LlmProvider): string {
  switch (provider) {
    case 'google':
      return 'Google';
    case 'anthropic':
      return 'Anthropic';
    case 'openrouter':
      return 'OpenRouter';
    case 'openai':
      return 'OpenAI';
  }
}

export const MODEL_PRESETS: readonly ModelPreset[] = [
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    provider: 'google',
    apiModel: 'gemini-2.5-pro',
  },
  {
    id: 'claude-sonnet-4-5-20250929',
    label: 'Claude Sonnet 4.5',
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

export const PROVIDER_FALLBACK_MODELS: Record<
  LlmProvider,
  readonly ModelPreset[]
> = {
  google: [
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      provider: 'google',
      apiModel: 'gemini-2.5-pro',
    },
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      provider: 'google',
      apiModel: 'gemini-2.5-flash',
    },
  ],
  anthropic: [
    {
      id: 'claude-sonnet-4-5-20250929',
      label: 'Claude Sonnet 4.5',
      provider: 'anthropic',
      apiModel: 'claude-sonnet-4-5-20250929',
    },
  ],
  openrouter: [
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
  ],
  openai: [
    {
      id: 'gpt-4.1',
      label: 'gpt-4.1',
      provider: 'openai',
      apiModel: 'gpt-4.1',
    },
    {
      id: 'gpt-4o',
      label: 'gpt-4o',
      provider: 'openai',
      apiModel: 'gpt-4o',
    },
  ],
};
