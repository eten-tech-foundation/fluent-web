import type { TFunction } from 'i18next';

export function formatCommentBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function formatCommentTimestamp(
  isoString: string,
  now = new Date(),
  t?: TFunction,
  locale = 'en-US'
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const diffMs = Math.max(0, now.getTime() - date.getTime());
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const calendarDays = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86_400_000);

  if (diffMs < 60_000) {
    return t?.('comments.now', 'Just now') ?? 'Just now';
  }
  if (diffMs < 3_600_000) {
    const n = Math.floor(diffMs / 60_000);
    return t?.('comments.minutes', `${n}m ago`, { n }) ?? `${n}m ago`;
  }
  if (calendarDays === 0) {
    const n = Math.floor(diffMs / 3_600_000);
    return t?.('comments.hours', `${n}h ago`, { n }) ?? `${n}h ago`;
  }
  if (calendarDays === 1) {
    return t?.('comments.yesterday', 'Yesterday') ?? 'Yesterday';
  }
  if (diffMs <= 7 * 86_400_000 && calendarDays <= 7) {
    const n = calendarDays;
    return t?.('comments.days', `${n}d ago`, { n }) ?? `${n}d ago`;
  }
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date);
}

export function formatShortDate(isoString: string, locale = 'en-US'): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date);
}

export function formatFullCommentDateTime(isoString: string, locale = 'en-US'): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(date);
}

export function formatPericopeRange(params: {
  bookName?: string;
  startChapterNumber: number;
  startVerseNumber: number;
  endChapterNumber: number;
  endVerseNumber: number;
}): string {
  const { bookName, startChapterNumber, startVerseNumber, endChapterNumber, endVerseNumber } =
    params;
  const prefix = bookName ? `${bookName} ` : '';
  if (startChapterNumber === endChapterNumber) {
    if (startVerseNumber === endVerseNumber) {
      return `${prefix}${startChapterNumber}:${startVerseNumber}`;
    }
    return `${prefix}${startChapterNumber}:${startVerseNumber}-${endVerseNumber}`;
  }
  return `${prefix}${startChapterNumber}:${startVerseNumber}-${endChapterNumber}:${endVerseNumber}`;
}
