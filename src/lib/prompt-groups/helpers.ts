import type { PromptGroupPolarity } from '@/db/schema';

export const CANONICAL_UNIVERSE_LABELS = [
  'Nifty 500',
  'Nifty Smallcap 250',
  'Nifty Microcap 250',
  'Nifty Midcap 150',
  'Nifty Next 50',
  'Nifty 100',
  'Multi-Cap',
  'S&P 500',
  'Nasdaq 100',
  'Russell 2000',
  'Russell 1000',
  'S&P MidCap 400',
  'S&P SmallCap 600',
  'US All-Cap',
] as const;

export const NEW_PORTFOLIO_BADGE_HOURS = 48;

/** Whitespace-normalized, lowercased representation used for deterministic prompt_hash matching. */
export function normalizePromptForHash(promptText: string): string {
  return promptText.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function slugifyGroupTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || 'prompt-group';
}

export function inferUniverseLabel(
  promptText: string,
  title?: string | null
): string | null {
  const combined = `${title ?? ''} ${promptText}`.toLowerCase();
  if (/s\s*&\s*p\s*mid\s*cap\s*400|\bspx?400\b|\bmidcap\s*400\b/i.test(combined)) {
    return 'S&P MidCap 400';
  }
  if (/s\s*&\s*p\s*small\s*cap\s*600|\bspx?600\b|\bsmallcap\s*600\b/i.test(combined)) {
    return 'S&P SmallCap 600';
  }
  if (/s\s*&\s*p\s*500|\bsp\s*500\b/i.test(combined)) {
    return 'S&P 500';
  }
  if (/nasdaq\s*100|\bndx\b/i.test(combined)) {
    return 'Nasdaq 100';
  }
  if (/russell\s*2000/i.test(combined)) {
    return 'Russell 2000';
  }
  if (/russell\s*1000/i.test(combined)) {
    return 'Russell 1000';
  }
  if (/\bus\s+all[-\s]*cap\b/i.test(combined)) {
    return 'US All-Cap';
  }
  if (/micro\s*cap\s*250|microcap/i.test(combined)) {
    return 'Nifty Microcap 250';
  }
  if (/small\s*cap\s*250|small\s*case\s*250|smallcap/i.test(combined)) {
    return 'Nifty Smallcap 250';
  }
  if (/mid\s*cap\s*150|midcap/i.test(combined)) {
    return 'Nifty Midcap 150';
  }
  if (/nifty\s*next\s*50/i.test(combined)) {
    return 'Nifty Next 50';
  }
  if (/nifty\s*100/i.test(combined)) {
    return 'Nifty 100';
  }
  if (/nifty\s*500/i.test(combined)) {
    return 'Nifty 500';
  }
  if (
    /multi[-\s]*cap|large,?\s*mid\s*(?:and|&)\s*small\s*cap/i.test(combined)
  ) {
    return 'Multi-Cap';
  }
  return null;
}

export function inferPromptPolarity(
  promptText: string,
  title?: string | null
): PromptGroupPolarity {
  const combined = `${title ?? ''} ${promptText}`.toLowerCase();
  if (
    /\b(forensic|red\s+flag|bearish\s+watchlist|rigged|fraud|short\s+ideas|avoid\s+list)\b/i.test(
      combined
    )
  ) {
    return 'bearish_watchlist';
  }
  return 'long';
}

export function computeGroupDateStats(startDates: readonly string[]): {
  hasMixedStartDates: boolean;
  minStartDate: string | null;
  maxStartDate: string | null;
} {
  const clean = startDates
    .map((d) => d.slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (clean.length === 0) {
    return { hasMixedStartDates: false, minStartDate: null, maxStartDate: null };
  }
  const minStartDate = clean[0];
  const maxStartDate = clean[clean.length - 1];
  return {
    hasMixedStartDates: minStartDate !== maxStartDate,
    minStartDate,
    maxStartDate,
  };
}

export function isLockedRecently(
  createdAtIso: string,
  nowMs: number = Date.now(),
  hours: number = NEW_PORTFOLIO_BADGE_HOURS
): boolean {
  const createdMs = new Date(createdAtIso).getTime();
  if (Number.isNaN(createdMs)) return false;
  const ageMs = nowMs - createdMs;
  // Allow modest client-vs-server clock skew (up to 10 minutes behind)
  return ageMs >= -600_000 && ageMs <= hours * 3_600_000;
}

/** Strips redundant vendor suffixes, date tags, and personal age tags from legacy portfolio titles. */
export function cleanGroupDisplayTitle(
  rawTitle: string,
  promptText = ''
): string {
  let title = rawTitle.trim();

  // Drop trailing vendor/model suffixes like " - Claude Sonnet", " - Gemini Neon", " - ChatGPT"
  title = title.replace(
    /\s+[-–—]\s+(?:claude(?:\s+[\w.]+)*|gemini(?:\s+[\w.]+)*|chat\s*gpt(?:\s+[\w.]+)*|gpt[-\s]?[\w.]+|grok(?:\s+[\w.]+)*|deepseek(?:\s+[\w.]+)*|amazon\s+ergo(?:\s+[\w.]+)*|qwen[\w.\s]*|mistral[\w.\s]*|kimi[\w.\s]*)$/i,
    ''
  );

  // Drop personal age tags like "(Age 40)"
  title = title.replace(/\s*\(\s*age\s+\d+\s*\)/gi, '');

  // Drop redundant month/year suffixes like "(Dec 2026)"
  title = title.replace(
    /\s*\(\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+20\d{2}\s*\)/gi,
    ''
  );

  // Fix "Nifty 250" -> "Nifty Smallcap 250" when prompt refers to smallcap / smallcase 250
  if (/small\s*(?:cap|case)\s*250/i.test(`${rawTitle} ${promptText}`)) {
    title = title.replace(/\bnifty\s+250\b/gi, 'Nifty Smallcap 250');
  }

  return title.replace(/\s{2,}/g, ' ').trim();
}
