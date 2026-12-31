import { formatDisplayModelName } from '@/lib/llm/display';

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

export function formatModelLabel(modelId: string): string {
  return formatDisplayModelName(modelId);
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

const IST_OFFSET_MS = 330 * 60 * 1000;

export function formatTimestampCompact(iso: string | null): string {
  if (!iso) return 'Never synced';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  // Deterministic UTC+05:30 math (India has no DST) avoids Node vs browser ICU
  // formatting differences that cause React hydration mismatches.
  const ist = new Date(dt.getTime() + IST_OFFSET_MS);
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = MONTH_SHORT[ist.getUTCMonth()] ?? 'Jan';
  const year = ist.getUTCFullYear();
  const hour = String(ist.getUTCHours()).padStart(2, '0');
  const minute = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hour}:${minute} IST`;
}
