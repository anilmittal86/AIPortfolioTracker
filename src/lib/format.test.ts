import { describe, expect, it } from 'vitest';
import { formatModelLabel } from './format';

describe('formatModelLabel', () => {
  it('formats hyphenated and vendor-prefixed AI model slugs cleanly', () => {
    expect(formatModelLabel('gemini-4-neon')).toBe('Gemini 4 Neon');
    expect(formatModelLabel('gemini-4-neon-high')).toBe('Gemini 4 Neon High');
    expect(formatModelLabel('claude-fable-5-2')).toBe('Claude Fable 5.2');
    expect(formatModelLabel('claude-sonnet-4-5-20250929')).toBe(
      'Claude Sonnet 4.5'
    );
    expect(formatModelLabel('google/gemini-2.5-flash')).toBe(
      'Gemini 2.5 Flash'
    );
    expect(formatModelLabel('openai/gpt-4.1')).toBe('GPT-4.1');
  });
});
