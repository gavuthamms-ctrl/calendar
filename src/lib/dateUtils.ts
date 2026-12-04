import {
  addDays,
  addMinutes,
  addMonths,
  differenceInCalendarDays,
  format,
  getDay,
  getDaysInMonth,
  isValid,
  parse,
} from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { DateFormatOption, RepeatFrequency } from '../types.ts';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Checks whether a string is a valid IANA timezone identifier supported by the runtime.
 */
export function isValidIanaTimezone(timezone: string): boolean {
  if (!timezone || typeof timezone !== 'string') return false;
  const trimmed = timezone.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns a guaranteed-valid IANA timezone, falling back to Asia/Kolkata.
 */
export function resolveSafeTimezone(timezone?: string | null): string {
  if (timezone && isValidIanaTimezone(timezone)) {
    return timezone.trim();
  }
  return DEFAULT_TIMEZONE;
}

/**
 * Checks whether a string is a strictly valid calendar ISO date (YYYY-MM-DD).
 * Rejects rollover dates like 2026-02-31 or 2026-13-01.
 */
export function isValidIsoDate(isoDate: string): boolean {
  if (!ISO_DATE_RE.test(isoDate)) return false;
  const parsed = parse(`${isoDate} 12:00`, 'yyyy-MM-dd HH:mm', new Date(2000, 0, 1));
  return isValid(parsed) && format(parsed, 'yyyy-MM-dd') === isoDate;
}

/**
 * Checks whether a string is a valid 24-hour HH:mm wall-clock time.
 */
export function isValidTimeHHmm(time: string): boolean {
  return TIME_HHMM_RE.test(time);
}

/**
 * Strictly parses an ISO date (YYYY-MM-DD) into a Date anchored at 12:00 local noon
 * to avoid midnight DST transitions while supporting date-fns calendar arithmetic.
 */
export function parseStrictIsoDate(isoDate: string): Date {
  if (!ISO_DATE_RE.test(isoDate)) {
    throw new Error(`Invalid ISO date format: ${isoDate}`);
  }
  const parsed = parse(`${isoDate} 12:00`, 'yyyy-MM-dd HH:mm', new Date(2000, 0, 1));
  if (!isValid(parsed) || format(parsed, 'yyyy-MM-dd') !== isoDate) {
    throw new Error(`Invalid calendar date: ${isoDate}`);
  }
  return parsed;
}

/**
 * Returns the current calendar date (YYYY-MM-DD) in the given IANA timezone.
 */
export function getTodayInTimezone(
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): string {
  const safeTz = resolveSafeTimezone(timezone);
  return formatInTimeZone(now, safeTz, 'yyyy-MM-dd');
}

/**
 * Returns the current wall-clock HH:mm in the given IANA timezone.
 */
export function getCurrentTimeInTimezone(
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): string {
  const safeTz = resolveSafeTimezone(timezone);
  const formatted = formatInTimeZone(now, safeTz, 'HH:mm');
  return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
}

/**
 * Returns an ISO YYYY-MM-DD string from a UTC Date (kept for compatibility).
 */
export function formatUtcDateToIso(date: Date): string {
  return formatInTimeZone(date, 'UTC', 'yyyy-MM-dd');
}

/**
 * Parses YYYY-MM-DD into UTC midnight milliseconds after strict calendar validation.
 */
export function parseIsoDateToUtcMs(isoDate: string): number {
  parseStrictIsoDate(isoDate);
  return fromZonedTime(`${isoDate}T00:00:00`, 'UTC').getTime();
}

/**
 * Computes exact signed calendar day difference: toIsoDate - fromIsoDate.
 * Positive means toIsoDate is in the future; 0 means same day; negative means overdue.
 */
export function diffCalendarDays(fromIsoDate: string, toIsoDate: string): number {
  const fromDate = parseStrictIsoDate(fromIsoDate);
  const toDate = parseStrictIsoDate(toIsoDate);
  return differenceInCalendarDays(toDate, fromDate);
}

/**
 * Adds a signed number of calendar days to an ISO date string.
 */
export function addCalendarDays(isoDate: string, days: number): string {
  const base = parseStrictIsoDate(isoDate);
  return format(addDays(base, days), 'yyyy-MM-dd');
}

/**
 * Adds months while safely clamping month-end days (e.g., Jan 31 + 1 month -> Feb 28 or Feb 29 in leap year).
 */
export function addMonthsClamped(isoDate: string, monthsToAdd: number): string {
  const base = parseStrictIsoDate(isoDate);
  return format(addMonths(base, monthsToAdd), 'yyyy-MM-dd');
}

/**
 * Calculates the next due date for a recurring reminder, handling leap years and month-end dates accurately.
 */
export function calculateNextOccurrenceDate(
  currentDueDate: string,
  frequency: RepeatFrequency,
  customIntervalDays: number = 0
): string | null {
  switch (frequency) {
    case 'none':
      return null;
    case 'daily':
      return addCalendarDays(currentDueDate, 1);
    case 'weekly':
      return addCalendarDays(currentDueDate, 7);
    case 'monthly':
      return addMonthsClamped(currentDueDate, 1);
    case 'quarterly':
      return addMonthsClamped(currentDueDate, 3);
    case 'half-yearly':
      return addMonthsClamped(currentDueDate, 6);
    case 'yearly':
      return addMonthsClamped(currentDueDate, 12);
    case 'custom': {
      const interval = Math.max(1, Math.min(3650, Math.floor(customIntervalDays || 1)));
      return addCalendarDays(currentDueDate, interval);
    }
    default:
      return null;
  }
}

/**
 * Formats an ISO YYYY-MM-DD date string according to the user's preferred DateFormatOption.
 */
export function formatDisplayDate(
  isoDate: string,
  dateFormat: DateFormatOption = 'DD MMM YYYY'
): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const parsed = parseStrictIsoDate(isoDate);
  switch (dateFormat) {
    case 'YYYY-MM-DD':
      return format(parsed, 'yyyy-MM-dd');
    case 'MM/DD/YYYY':
      return format(parsed, 'MM/dd/yyyy');
    case 'DD/MM/YYYY':
      return format(parsed, 'dd/MM/yyyy');
    case 'DD MMM YYYY':
    default:
      return format(parsed, 'd MMM yyyy');
  }
}

/**
 * Formats an ISO date in long human-readable form (e.g., "14 May 2026").
 */
export function formatLongDate(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  return format(parseStrictIsoDate(isoDate), 'd MMMM yyyy');
}

/**
 * Formats a YYYY-MM year/month label (e.g., "May 2026" or "May '26").
 */
export function formatMonthLabel(year: number, monthIndex0: number, pattern: string = 'MMMM yyyy'): string {
  const iso = `${String(year).padStart(4, '0')}-${String(monthIndex0 + 1).padStart(2, '0')}-01`;
  return format(parseStrictIsoDate(iso), pattern);
}

/**
 * Formats a weekday short name (e.g., "Mon", "Tue") for an ISO date.
 */
export function formatWeekdayShort(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '';
  return format(parseStrictIsoDate(isoDate), 'EEE');
}

/**
 * Returns calendar grid metadata (first day of week 0=Sun..6=Sat and number of days in month).
 */
export function getMonthGridMeta(year: number, monthIndex0: number): {
  firstWeekday: number;
  daysInMonth: number;
} {
  const firstDayIso = `${String(year).padStart(4, '0')}-${String(monthIndex0 + 1).padStart(2, '0')}-01`;
  const firstDate = parseStrictIsoDate(firstDayIso);
  return {
    firstWeekday: getDay(firstDate),
    daysInMonth: getDaysInMonth(firstDate),
  };
}

/**
 * Computes RFC3339 offset string (e.g., "+05:30", "-04:00", "+00:00") for a local calendar
 * date and HH:mm wall-clock time in the specified IANA timezone (DST-aware).
 */
export function getTimezoneOffsetString(
  isoDate: string,
  timeHHmm: string,
  timezone: string
): string {
  if (!isValidIsoDate(isoDate) || !isValidTimeHHmm(timeHHmm)) return '+00:00';
  const safeTz = resolveSafeTimezone(timezone);
  const instant = fromZonedTime(`${isoDate}T${timeHHmm}:00`, safeTz);
  const formatted = formatInTimeZone(instant, safeTz, 'XXX');
  return formatted === 'Z' ? '+00:00' : formatted;
}

/**
 * Computes RFC3339 start and end dateTime values (default 30-minute timed event) in the given IANA timezone,
 * safely handling midnight rollover, month/year boundaries, leap years, and DST transitions.
 */
export function computeEventStartEnd(
  dueDate: string,
  dueTime: string,
  timezone: string,
  durationMinutes: number = 30
): {
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
} {
  const safeTime = isValidTimeHHmm(dueTime) ? dueTime : '09:00';
  const safeTz = resolveSafeTimezone(timezone);
  const safeDuration = Math.max(5, Math.floor(durationMinutes));

  // Validate date before zoned conversion
  parseStrictIsoDate(dueDate);
  const startInstant = fromZonedTime(`${dueDate}T${safeTime}:00`, safeTz);
  const endInstant = addMinutes(startInstant, safeDuration);

  const formatRfc3339 = (instant: Date): string => {
    const raw = formatInTimeZone(instant, safeTz, "yyyy-MM-dd'T'HH:mm:ssXXX");
    return raw.endsWith('Z') ? `${raw.slice(0, -1)}+00:00` : raw;
  };

  return {
    start: {
      dateTime: formatRfc3339(startInstant),
      timeZone: safeTz,
    },
    end: {
      dateTime: formatRfc3339(endInstant),
      timeZone: safeTz,
    },
  };
}

/**
 * Extracts local YYYY-MM-DD and HH:mm from a Google Calendar event start object
 * (`{ dateTime, timeZone }` or all-day `{ date }`) in the target IANA timezone.
 */
export function parseGoogleEventStart(
  start: { dateTime?: string; date?: string; timeZone?: string } | undefined,
  fallbackTimezone: string = DEFAULT_TIMEZONE
): { dueDate: string; dueTime: string } | null {
  if (!start) return null;
  if (start.date && isValidIsoDate(start.date)) {
    return { dueDate: start.date, dueTime: '09:00' };
  }
  if (start.dateTime) {
    const instant = new Date(start.dateTime);
    if (!isValid(instant)) return null;
    const tz = resolveSafeTimezone(start.timeZone || fallbackTimezone);
    const dueDate = formatInTimeZone(instant, tz, 'yyyy-MM-dd');
    const dueTimeRaw = formatInTimeZone(instant, tz, 'HH:mm');
    const dueTime = dueTimeRaw.startsWith('24:') ? `00:${dueTimeRaw.slice(3)}` : dueTimeRaw;
    return { dueDate, dueTime };
  }
  return null;
}

/**
 * Formats a timestamp string (ISO or Firestore timestamp) into a clean display label
 * in the user's preferred timezone.
 */
export function formatInstantInTimezone(
  isoString: string,
  timezone: string = DEFAULT_TIMEZONE,
  pattern: string = 'd MMM yyyy, HH:mm'
): string {
  const parsed = new Date(isoString);
  if (!isValid(parsed)) return isoString;
  return formatInTimeZone(parsed, resolveSafeTimezone(timezone), pattern);
}
