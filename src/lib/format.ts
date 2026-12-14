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
  if (value === null || !Number.isFinite(value)) return 'text-[#9CA3AF]';
  if (value > 0) return 'text-[#15803D]';
  if (value < 0) return 'text-[#B91C1C]';
  return 'text-[#111111]';
}

export function formatModelLabel(modelId: string): string {
  if (modelId === 'gemini-4-neon') return 'Gemini 4 Neon';
  if (modelId === 'claude-fable-5-2') return 'Claude Fable 5.2';
  return modelId;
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
