import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';

export const ASIA_JAKARTA_TZ = 'Asia/Jakarta';

/**
 * Returns today's calendar date (YYYY-MM-DD) in Asia/Jakarta timezone.
 */
export function getTodayJakartaDate(): string {
  return formatInTimeZone(new Date(), ASIA_JAKARTA_TZ, 'yyyy-MM-dd');
}

/**
 * Returns the current year-month (YYYY-MM) in Asia/Jakarta timezone.
 */
export function getCurrentJakartaYearMonth(referenceDate: Date = new Date()): string {
  return formatInTimeZone(referenceDate, ASIA_JAKARTA_TZ, 'yyyy-MM');
}

/**
 * Formats a YYYY-MM string as an Indonesian month & year label (e.g. "Desember 2026").
 */
export function formatJakartaYearMonth(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  if (!match) return yearMonth;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const localMonthDate = new Date(year, month - 1, 1);
  return format(localMonthDate, 'MMMM yyyy', { locale: idLocale });
}

/**
 * Formats a YYYY-MM-DD database DATE string as a pure local calendar date
 * without UTC-to-local day-shift bugs.
 */
export function formatExpenseDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return dateStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const localCalendarDate = new Date(year, month - 1, day);
  return format(localCalendarDate, 'dd MMM yyyy', { locale: idLocale });
}

/**
 * Formats a UTC TIMESTAMPTZ string for display in Asia/Jakarta (WIB).
 */
export function formatJakartaDateTime(isoStr: string): string {
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) return isoStr;
  return `${formatInTimeZone(parsed, ASIA_JAKARTA_TZ, 'dd MMM yyyy, HH:mm', { locale: idLocale })} WIB`;
}
