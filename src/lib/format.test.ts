import { describe, expect, it } from 'vitest';
import {
  formatModelLabel,
  formatPortfolioDisplayTitle,
  formatTimestampCompact,
  returnColorClass,
} from './format';

describe('formatters', () => {
  it('returns crisp light and dark mode semantic colors for return values', () => {
    expect(returnColorClass(4.25)).toBe('text-emerald-700 dark:text-emerald-400');
    expect(returnColorClass(-1.8)).toBe('text-rose-700 dark:text-rose-400');
    expect(returnColorClass(0)).toBe('text-zinc-700 dark:text-zinc-300');
    expect(returnColorClass(null)).toBe('text-zinc-400 dark:text-zinc-500');
  });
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

  it('condenses long raw prompt titles cleanly while preserving curated titles', () => {
    expect(
      formatPortfolioDisplayTitle('Nifty Smallcap 250 · Low-Debt Growth')
    ).toBe('Nifty Smallcap 250 · Low-Debt Growth');

    expect(
      formatPortfolioDisplayTitle(
        'Find 100 companies out of Nifty 500 which have the highest FII buying.'
      )
    ).toBe('100 Nifty 500 · Highest FII buying');

    const longSmallcap = formatPortfolioDisplayTitle(
      'Select 20 Nifty Smallcap 250 Indian companies with low debt-to-equity, high earnings growth, positive operating cash flows, and high profitability.'
    );
    expect(longSmallcap.startsWith('20 Nifty Smallcap 250 · Low debt-to-equity')).toBe(
      true
    );
    expect(longSmallcap.length).toBeLessThanOrEqual(68);
  });

  it('formats IST timestamps deterministically without locale ICU drift', () => {
    expect(formatTimestampCompact('2026-12-31T05:51:00.000Z')).toBe(
      '31 Dec 2026, 11:21 IST'
    );
    expect(formatTimestampCompact('2026-12-31T20:05:00.000Z')).toBe(
      '01 Jan 2027, 01:35 IST'
    );
    expect(formatTimestampCompact(null)).toBe('Never synced');
  });
});
