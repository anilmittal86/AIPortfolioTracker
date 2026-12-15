const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatDisplayDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = isoDate.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = match[3];
  const month = MONTH_SHORT[monthIdx] ?? match[2];
  return `${day} ${month} ${year}`;
}

export function formatReturnText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function returnColorClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return 'text-zinc-400 dark:text-zinc-500';
  }
  if (value > 0) return 'text-emerald-700 dark:text-emerald-400';
  if (value < 0) return 'text-rose-700 dark:text-rose-400';
  return 'text-zinc-700 dark:text-zinc-300';
}

const UPPERCASE_WORDS = new Set(['gpt', 'ai', 'o1', 'o3', 'o4']);

export function formatModelLabel(modelId: string): string {
  const cleaned = modelId.trim();
  if (!cleaned) return cleaned;
  if (cleaned === 'gemini-4-neon') return 'Gemini 4 Neon';
  if (cleaned === 'claude-fable-5-2') return 'Claude Fable 5.2';

  // Strip provider prefix (e.g. google/gemini-2.5-flash -> gemini-2.5-flash)
  const slashIdx = cleaned.lastIndexOf('/');
  const core = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;

  // Strip trailing YYYYMMDD release stamp (e.g. claude-sonnet-4-5-20250929)
  const withoutDate = core.replace(/-\d{8}$/, '');

  const rawTokens = withoutDate.split('-').filter(Boolean);
  const formattedTokens: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const nextTok = rawTokens[i + 1];

    // Join adjacent numeric version segments: e.g. 5-2 -> 5.2, 4-5 -> 4.5
    if (/^\d+$/.test(tok) && nextTok && /^\d+$/.test(nextTok)) {
      formattedTokens.push(`${tok}.${nextTok}`);
      i++;
      continue;
    }

    const lower = tok.toLowerCase();
    if (UPPERCASE_WORDS.has(lower)) {
      formattedTokens.push(lower.toUpperCase());
    } else if (/^gpt-\d/i.test(tok) || /^\d/.test(tok)) {
      formattedTokens.push(tok);
    } else if (lower === '4o') {
      formattedTokens.push('4o');
    } else {
      formattedTokens.push(lower.charAt(0).toUpperCase() + lower.slice(1));
    }
  }

  // Collapse "GPT 4.1" -> "GPT-4.1" for idiomatic display
  return formattedTokens.join(' ').replace(/\bGPT (\d)/g, 'GPT-$1');
}

export function formatPortfolioDisplayTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= 48 || !/^(?:select|find)\s+/i.test(trimmed)) {
    return trimmed;
  }

  let body = trimmed.replace(/^(?:select|find)\s+/i, '').replace(/[.]+$/, '');
  body = body
    .replace(/\bIndian\s+companies\b/gi, '')
    .replace(/\bcompanies\s+out\s+of\s+/gi, ' ')
    .replace(/\bout\s+of\s+/gi, ' ')
    .replace(/\bcompanies\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const splitMatch = body.match(
    /^(.+?)\s+(?:with|showing|which\s+have|which\s+can|that\s+have|that)\s+(.+)$/i
  );

  let formatted: string;
  if (splitMatch) {
    const subject = splitMatch[1].trim();
    const rawQual = splitMatch[2].trim().replace(/^(?:the\s+|a\s+|an\s+)/i, '');
    const qualifier =
      rawQual.length > 0
        ? rawQual.charAt(0).toUpperCase() + rawQual.slice(1)
        : rawQual;
    formatted = qualifier ? `${subject} · ${qualifier}` : subject;
  } else {
    formatted = body;
  }

  if (formatted.length <= 68) {
    return formatted;
  }

  const sliced = formatted.slice(0, 67);
  const lastSpace = sliced.lastIndexOf(' ');
  const prefix = (lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced)
    .replace(/[,;:\s]+$/, '')
    .trim();
  return `${prefix}…`;
}

export function formatTimestampCompact(iso: string | null): string {
  if (!iso) return 'Never synced';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return (
    dt.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }) + ' IST'
  );
}
