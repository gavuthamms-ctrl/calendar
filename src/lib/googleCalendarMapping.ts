import { PriorityLevel, Reminder, ReminderStatus, UserSettings } from '../types.ts';
import { addCalendarDays, formatCurrency } from './reminderEngine.ts';

export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

export type CalendarSyncTrigger =
  | 'create'
  | 'update'
  | 'postpone'
  | 'complete'
  | 'reopen'
  | 'cancel'
  | 'delete'
  | 'restore'
  | 'backfill';

export type CalendarSyncAction = 'upsert' | 'patch' | 'delete' | 'skip';

export interface GoogleCalendarEventPayload {
  id: string;
  summary: string;
  description: string;
  start: {
    dateTime: string;
    timeZone: string;
  };
  end: {
    dateTime: string;
    timeZone: string;
  };
  colorId: string;
  transparency: 'opaque';
  extendedProperties: {
    private: {
      myReminderId: string;
      ownerUid: string;
      source: 'myreminder';
    };
  };
  reminders: {
    useDefault: false;
    overrides: { method: 'popup'; minutes: number }[];
  };
}

/**
 * Derives a deterministic, Google Calendar API v3 compliant event ID from a Reminder ID.
 * Google Calendar event IDs must be 5..1024 characters from lowercase [a-v0-9].
 * Encoding UTF-8 bytes as lowercase hex [0-9a-f] prefixed with 'mr' guarantees charset validity,
 * injectivity, and determinism across tabs and devices.
 */
export function deriveGoogleEventId(reminderId: string): string {
  const input = reminderId || '0';
  const bytes = new TextEncoder().encode(input);
  let hex = 'mr';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  if (hex.length < 5) {
    hex = hex.padEnd(5, '0');
  }
  return hex.slice(0, 1024);
}

/**
 * Computes an RFC3339 offset string (e.g. "+05:30", "-04:00", "+00:00") for a local calendar
 * date and HH:mm wall-clock time in the specified IANA timezone (DST-aware).
 */
export function getTimezoneOffsetString(isoDate: string, timeHHmm: string, timezone: string): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeHHmm);
  if (!dateMatch || !timeMatch) return '+00:00';

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const parseOffsetMinutes = (offsetText: string): number | null => {
    if (offsetText === 'GMT' || offsetText === 'UTC') return 0;
    const m = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offsetText);
    if (!m) return null;
    const sign = m[1] === '+' ? 1 : -1;
    return sign * (Number(m[2]) * 60 + Number(m[3]));
  };

  const formatOffset = (totalMinutes: number): string => {
    const sign = totalMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(totalMinutes);
    const hh = String(Math.floor(abs / 60)).padStart(2, '0');
    const mm = String(abs % 60).padStart(2, '0');
    return `${sign}${hh}:${mm}`;
  };

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'longOffset',
    });

    const getOffsetAt = (utcMs: number): number => {
      const parts = formatter.formatToParts(new Date(utcMs));
      const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
      return parseOffsetMinutes(tzPart) ?? 0;
    };

    // Two-pass refinement handles DST boundary days accurately
    const roughUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
    const offset1 = getOffsetAt(roughUtcMs);
    const refinedUtcMs = roughUtcMs - offset1 * 60_000;
    const offset2 = getOffsetAt(refinedUtcMs);
    return formatOffset(offset2);
  } catch {
    return '+00:00';
  }
}

/**
 * Computes RFC3339 start and end dateTime values (30-minute timed event) in the user's IANA timezone,
 * safely rolling over midnight, month, and year boundaries.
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
  const safeTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(dueTime) ? dueTime : '09:00';
  const safeTz = timezone && timezone.trim() ? timezone.trim() : 'Asia/Kolkata';

  const [hStr, mStr] = safeTime.split(':');
  const startTotalMinutes = Number(hStr) * 60 + Number(mStr);
  const endTotalMinutes = startTotalMinutes + Math.max(5, Math.floor(durationMinutes));

  const dayRollover = Math.floor(endTotalMinutes / 1440);
  const endMinutesOfDay = endTotalMinutes % 1440;
  const endDate = dayRollover > 0 ? addCalendarDays(dueDate, dayRollover) : dueDate;
  const endHH = String(Math.floor(endMinutesOfDay / 60)).padStart(2, '0');
  const endMM = String(endMinutesOfDay % 60).padStart(2, '0');
  const endTime = `${endHH}:${endMM}`;

  const startOffset = getTimezoneOffsetString(dueDate, safeTime, safeTz);
  const endOffset = getTimezoneOffsetString(endDate, endTime, safeTz);

  return {
    start: {
      dateTime: `${dueDate}T${safeTime}:00${startOffset}`,
      timeZone: safeTz,
    },
    end: {
      dateTime: `${endDate}T${endTime}:00${endOffset}`,
      timeZone: safeTz,
    },
  };
}

/**
 * Maps MyReminder priority and completion status to Google Calendar event color IDs.
 * Completed -> 8 (Graphite), Urgent -> 11 (Tomato), High -> 6 (Tangerine),
 * Medium -> 9 (Blueberry), Low -> 2 (Sage).
 */
export function getPriorityColorId(priority: PriorityLevel, status: ReminderStatus): string {
  if (status === 'completed') return '8';
  switch (priority) {
    case 'urgent':
      return '11';
    case 'high':
      return '6';
    case 'medium':
      return '9';
    case 'low':
    default:
      return '2';
  }
}

/**
 * Builds the Google Calendar v3 event resource payload for a MyReminder item.
 */
export function buildGoogleCalendarEvent(
  reminder: Reminder,
  settings: Pick<UserSettings, 'timezone' | 'googleCalendarRemindersEnabled'>
): GoogleCalendarEventPayload {
  const isCompleted = reminder.status === 'completed';
  const baseSummary =
    reminder.isPayment && reminder.amount > 0
      ? `💳 ${reminder.title} — ${formatCurrency(reminder.amount, reminder.currency)}`
      : reminder.title;
  const summary = isCompleted ? `✅ ${baseSummary}` : baseSummary;

  const lines: string[] = [];
  lines.push(`Category: ${reminder.category}`);
  lines.push(`Priority: ${reminder.priority.charAt(0).toUpperCase() + reminder.priority.slice(1)}`);
  lines.push(`Status: ${isCompleted ? 'Completed' : 'Pending'}`);

  if (reminder.isPayment && reminder.amount > 0) {
    lines.push(`Amount: ${formatCurrency(reminder.amount, reminder.currency)} (${reminder.currency})`);
  }
  if (reminder.paymentReference) {
    lines.push(`Reference: ${reminder.paymentReference}`);
  }
  if (reminder.repeatFrequency !== 'none') {
    const repeatText =
      reminder.repeatFrequency === 'custom'
        ? `Every ${reminder.customIntervalDays} days`
        : reminder.repeatFrequency;
    lines.push(`Repeats: ${repeatText}`);
  }
  if (reminder.description) {
    lines.push('');
    lines.push(reminder.description);
  }
  if (reminder.notes) {
    lines.push('');
    lines.push(`Notes: ${reminder.notes}`);
  }
  lines.push('');
  lines.push('Managed by MyReminder — edit in the app');

  const { start, end } = computeEventStartEnd(reminder.dueDate, reminder.dueTime, settings.timezone);

  const useSevenDayOverrides =
    !isCompleted &&
    reminder.sevenDayReminderEnabled &&
    settings.googleCalendarRemindersEnabled !== false;

  const overrides: { method: 'popup'; minutes: number }[] = isCompleted
    ? []
    : useSevenDayOverrides
      ? [
          { method: 'popup', minutes: 10080 }, // 7 days before
          { method: 'popup', minutes: 7200 },  // 5 days before
          { method: 'popup', minutes: 4320 },  // 3 days before
          { method: 'popup', minutes: 1440 },  // 1 day before
          { method: 'popup', minutes: 0 },     // At due time
        ]
      : [{ method: 'popup', minutes: 0 }];

  return {
    id: deriveGoogleEventId(reminder.id),
    summary,
    description: lines.join('\n'),
    start,
    end,
    colorId: getPriorityColorId(reminder.priority, reminder.status),
    transparency: 'opaque',
    extendedProperties: {
      private: {
        myReminderId: reminder.id,
        ownerUid: reminder.ownerId,
        source: 'myreminder',
      },
    },
    reminders: {
      useDefault: false,
      overrides,
    },
  };
}

/**
 * Pure decision table mapping a reminder lifecycle trigger to the Google Calendar API operation.
 */
export function decideCalendarSyncAction(
  trigger: CalendarSyncTrigger,
  reminder: Pick<Reminder, 'status' | 'addToGoogleCalendar' | 'googleEventId'>,
  globalSyncEnabled: boolean
): CalendarSyncAction {
  if (!globalSyncEnabled) {
    return 'skip';
  }

  if (trigger === 'delete' || trigger === 'cancel' || reminder.status === 'cancelled') {
    return 'delete';
  }

  if (reminder.addToGoogleCalendar === false) {
    return reminder.googleEventId ? 'delete' : 'skip';
  }

  if (trigger === 'create' || trigger === 'restore' || trigger === 'backfill') {
    return 'upsert';
  }

  // update, postpone, complete, reopen
  return reminder.googleEventId ? 'patch' : 'upsert';
}

/**
 * Computes exponential backoff delay with jitter, honoring HTTP Retry-After when present.
 */
export function computeBackoffDelayMs(
  attempt: number,
  retryAfterHeader?: string | null,
  randomFn: () => number = Math.random
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const numericSeconds = Number(trimmed);
    if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
      return Math.min(60_000, Math.max(250, Math.round(numericSeconds * 1000)));
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      const diff = parsedDate - Date.now();
      if (diff > 0) {
        return Math.min(60_000, diff);
      }
    }
  }

  const safeAttempt = Math.max(1, Math.floor(attempt));
  const base = Math.min(60_000, 1000 * Math.pow(2, safeAttempt - 1));
  const jitter = Math.floor(Math.max(0, Math.min(1, randomFn())) * 500);
  return Math.min(60_000, base + jitter);
}
