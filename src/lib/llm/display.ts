const UPPERCASE_WORDS = new Set(['gpt', 'ai', 'o1', 'o3', 'o4']);

const SPECIAL_CASING: Readonly<Record<string, string>> = {
  chatgpt: 'ChatGPT',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  claude: 'Claude',
  grok: 'Grok',
  kimi: 'Kimi',
  qwen: 'Qwen',
  qwen4: 'Qwen4',
  mistral: 'Mistral',
  amazon: 'Amazon',
  ergo: 'Ergo',
  '4o': '4o',
};

/**
 * Normalizes model identifiers and legacy display strings strictly for UI rendering.
 * Never mutates stored `model_id` / `api_model` database audit columns.
 */
export function formatDisplayModelName(modelId: string): string {
  const cleaned = modelId.trim();
  if (!cleaned) return cleaned;
  if (cleaned === 'gemini-4-neon') return 'Gemini 4 Neon';
  if (cleaned === 'claude-fable-5-2') return 'Claude Fable 5.2';
  if (cleaned.toLowerCase() === 'amazon/ergo-1.0') return 'Amazon Ergo 1.0';
  if (cleaned.toLowerCase() === 'amazon/ergo') return 'Amazon Ergo';

  // Strip provider prefix (e.g. google/gemini-2.5-flash -> gemini-2.5-flash)
  const slashIdx = cleaned.lastIndexOf('/');
  const core = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;

  // Strip trailing YYYYMMDD release stamp (e.g. claude-sonnet-4-5-20250929)
  const withoutDate = core.replace(/-\d{8}$/, '');

  const rawTokens = withoutDate.split(/[-\s]+/).filter(Boolean);
  const formattedTokens: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const nextTok = rawTokens[i + 1];

    // Join adjacent 1-2 digit version segments only (e.g. 5-2 -> 5.2, not 4-1214 -> 4.1214)
    if (/^\d{1,2}$/.test(tok) && nextTok && /^\d{1,2}$/.test(nextTok)) {
      formattedTokens.push(`${tok}.${nextTok}`);
      i++;
      continue;
    }

    const lower = tok.toLowerCase();
    if (SPECIAL_CASING[lower]) {
      formattedTokens.push(SPECIAL_CASING[lower]);
    } else if (UPPERCASE_WORDS.has(lower)) {
      formattedTokens.push(lower.toUpperCase());
    } else if (/^v\d/i.test(tok)) {
      formattedTokens.push(`V${tok.slice(1)}`);
    } else if (/^k\d/i.test(tok)) {
      formattedTokens.push(`K${tok.slice(1)}`);
    } else if (/^\d/.test(tok)) {
      formattedTokens.push(tok);
    } else {
      formattedTokens.push(lower.charAt(0).toUpperCase() + lower.slice(1));
    }
  }

  // Collapse "GPT 4.1" -> "GPT-4.1" and "GPT 6.3" -> "GPT-6.3" for idiomatic display
  return formattedTokens.join(' ').replace(/\bGPT (\d)/g, 'GPT-$1');
}

export function normalizeModelFilterKey(modelId: string): string {
  return formatDisplayModelName(modelId).trim().toLowerCase();
}

export interface ModelProviderMeta {
  key: string;
  label: string;
  dotClass: string;
}

export function getModelProviderMeta(
  modelId: string,
  modelProvider?: string | null
): ModelProviderMeta {
  const lowerId = modelId.trim().toLowerCase();
  const lowerProvider = (modelProvider ?? '').trim().toLowerCase();

  if (lowerId.includes('claude') || lowerProvider === 'anthropic') {
    return {
      key: 'anthropic',
      label: 'Anthropic',
      dotClass: 'bg-amber-600 dark:bg-amber-400',
    };
  }
  if (lowerId.includes('gemini') || lowerProvider === 'google') {
    return {
      key: 'google',
      label: 'Google',
      dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    };
  }
  if (
    lowerId.includes('gpt') ||
    lowerId.includes('chatgpt') ||
    lowerProvider === 'openai'
  ) {
    return {
      key: 'openai',
      label: 'OpenAI',
      dotClass: 'bg-zinc-900 dark:bg-zinc-200',
    };
  }
  if (lowerId.includes('deepseek')) {
    return {
      key: 'deepseek',
      label: 'DeepSeek',
      dotClass: 'bg-blue-600 dark:bg-blue-400',
    };
  }
  if (lowerId.includes('ergo') || lowerId.includes('amazon')) {
    return {
      key: 'amazon',
      label: 'Amazon',
      dotClass: 'bg-teal-600 dark:bg-teal-400',
    };
  }
  if (lowerId.includes('grok') || lowerId.startsWith('x-ai/')) {
    return {
      key: 'xai',
      label: 'xAI',
      dotClass: 'bg-indigo-600 dark:bg-indigo-400',
    };
  }
  if (lowerId.includes('kimi') || lowerId.includes('moonshot')) {
    return {
      key: 'moonshot',
      label: 'Moonshot',
      dotClass: 'bg-cyan-600 dark:bg-cyan-400',
    };
  }
  if (lowerId.includes('qwen')) {
    return {
      key: 'qwen',
      label: 'Qwen',
      dotClass: 'bg-violet-600 dark:bg-violet-400',
    };
  }
  if (lowerId.includes('mistral')) {
    return {
      key: 'mistral',
      label: 'Mistral',
      dotClass: 'bg-rose-500 dark:bg-rose-400',
    };
  }
  return {
    key: lowerProvider || 'other',
    label: lowerProvider
      ? lowerProvider.charAt(0).toUpperCase() + lowerProvider.slice(1)
      : 'Model',
    dotClass: 'bg-zinc-400 dark:bg-zinc-500',
  };
}
