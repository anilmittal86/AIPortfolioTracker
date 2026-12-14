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
