import {
  CURRENCY_OPTIONS,
  CurrencyCode,
  DateFormatOption,
  NotificationType,
  Reminder,
  RepeatFrequency,
  UserSettings,
} from '../types.ts';

export interface EvaluatedReminderAlert {
  reminderId: string;
  reminderTitle: string;
  amount: number;
  currency: CurrencyCode;
  dueDate: string;
  notificationDate: string;
  notificationType: NotificationType;
  daysRemaining: number;
  headline: string;
  message: string;
  logId: string;
}

export type ReminderBucket =
  | 'overdue'
  | 'due_today'
  | 'due_tomorrow'
  | 'due_in_3_days'
  | 'due_in_7_days'
  | 'upcoming_this_month'
  | 'upcoming_next_month'
  | 'later'
  | 'completed'
  | 'cancelled';

/**
 * Returns the current calendar date (YYYY-MM-DD) in the given IANA timezone.
 * Falls back safely to UTC if an unsupported timezone string is provided.
 */
export function getTodayInTimezone(timezone: string = 'Asia/Kolkata', now: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${year}-${month}-${day}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Returns the current wall-clock HH:mm in the given IANA timezone.
 */
export function getCurrentTimeInTimezone(timezone: string = 'Asia/Kolkata', now: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const formatted = formatter.format(now);
    return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
  } catch {
    return now.toISOString().slice(11, 16);
  }
}

/**
 * Parses YYYY-MM-DD into UTC midnight milliseconds to eliminate DST drift.
 */
export function parseIsoDateToUtcMs(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date format: ${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return Date.UTC(year, month, day);
}

/**
 * Formats UTC year/month/day into YYYY-MM-DD.
 */
export function formatUtcDateToIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes exact signed calendar day difference: toIsoDate - fromIsoDate.
 * Positive means toIsoDate is in the future; 0 means same day; negative means overdue.
 */
export function diffCalendarDays(fromIsoDate: string, toIsoDate: string): number {
  const fromMs = parseIsoDateToUtcMs(fromIsoDate);
  const toMs = parseIsoDateToUtcMs(toIsoDate);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Adds a signed number of calendar days to an ISO date string.
 */
export function addCalendarDays(isoDate: string, days: number): string {
  const ms = parseIsoDateToUtcMs(isoDate) + days * 86_400_000;
  return formatUtcDateToIso(new Date(ms));
}

/**
 * Adds months while safely clamping month-end days (e.g., Jan 31 + 1 month -> Feb 28 or Feb 29 in leap year).
 */
export function addMonthsClamped(isoDate: string, monthsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date format: ${isoDate}`);
  }
  const origYear = Number(match[1]);
  const origMonthIdx = Number(match[2]) - 1;
  const origDay = Number(match[3]);

  const totalMonths = origYear * 12 + origMonthIdx + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIdx = ((totalMonths % 12) + 12) % 12;

  // Day 0 of next month gives the last valid day of targetMonthIdx
  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(origDay, maxDayInTargetMonth);

  return formatUtcDateToIso(new Date(Date.UTC(targetYear, targetMonthIdx, clampedDay)));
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
 * Formats monetary values according to currency locale (e.g., ₹12,000 for INR).
 */
export function formatCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const meta = CURRENCY_OPTIONS.find((c) => c.code === currency) ?? CURRENCY_OPTIONS[0];
  try {
    return new Intl.NumberFormat(meta.locale, {
      style: 'currency',
      currency: meta.code,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `${meta.symbol}${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
  }
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Formats an ISO YYYY-MM-DD date string according to the user's preferred DateFormatOption.
 */
export function formatDisplayDate(isoDate: string, format: DateFormatOption = 'DD MMM YYYY'): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const [, yyyy, mm, dd] = match;
  const monthIdx = Number(mm) - 1;
  switch (format) {
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'DD MMM YYYY':
    default:
      return `${Number(dd)} ${MONTH_SHORT[monthIdx] ?? mm} ${yyyy}`;
  }
}

export function formatLongDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const [, yyyy, mm, dd] = match;
  const monthIdx = Number(mm) - 1;
  return `${Number(dd)} ${MONTH_LONG[monthIdx] ?? mm} ${yyyy}`;
}

/**
 * Generates a deterministic, Firestore-safe unique document ID for (reminderId, notificationDate, notificationType)
 * so duplicate daily notifications are prevented across devices, tabs, and server restarts.
 */
export function buildNotificationLogId(
  reminderId: string,
  notificationDate: string,
  notificationType: NotificationType
): string {
  const cleanRemId = reminderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const cleanDate = notificationDate.replace(/[^0-9-]/g, '').slice(0, 10);
  return `${cleanRemId}_${cleanDate}_${notificationType}`.slice(0, 128);
}

/**
 * Core Seven-Day Automatic Reminder Engine.
 * Evaluates a single reminder for a given user-local calendar date (todayIso).
 *
 * Rules:
 * - Completed or cancelled reminders NEVER emit notifications.
 * - Notifications start strictly 7 calendar days prior to dueDate (never at 8+ days).
 * - Days 7..2 -> countdown_7 .. countdown_2
 * - Day 1 -> countdown_1 ("due tomorrow")
 * - Day 0 -> due_today ("due today")
 * - Days < 0 -> overdue (only if settings.overdueAlertsEnabled is true)
 * - Respects user global sevenDayReminderEnabled & per-reminder sevenDayReminderEnabled for 7..1 countdowns.
 */
export function evaluateSevenDayReminder(
  reminder: Pick<
    Reminder,
    'id' | 'title' | 'isPayment' | 'amount' | 'currency' | 'dueDate' | 'status' | 'sevenDayReminderEnabled'
  >,
  todayIso: string,
  settings: Pick<UserSettings, 'sevenDayReminderEnabled' | 'dailyNotificationEnabled' | 'overdueAlertsEnabled'>
): EvaluatedReminderAlert | null {
  if (reminder.status !== 'pending') {
    return null;
  }

  if (!settings.dailyNotificationEnabled) {
    return null;
  }

  const daysRemaining = diffCalendarDays(todayIso, reminder.dueDate);
  const amountSuffix =
    reminder.isPayment && reminder.amount > 0 ? ` of ${formatCurrency(reminder.amount, reminder.currency)}` : '';
  const subjectWord = reminder.isPayment ? 'payment' : 'reminder';
  const dueDateReadable = formatLongDate(reminder.dueDate);

  // Outside the 7-day window (> 7 days before due date)
  if (daysRemaining > 7) {
    return null;
  }

  // 7-day countdown window (1 to 7 days before due date)
  if (daysRemaining >= 1 && daysRemaining <= 7) {
    if (!settings.sevenDayReminderEnabled || !reminder.sevenDayReminderEnabled) {
      return null;
    }

    const notificationType = `countdown_${daysRemaining}` as NotificationType;
    const timingPhrase = daysRemaining === 1 ? 'due tomorrow' : `due in ${daysRemaining} days`;
    const headline = `${reminder.title} Reminder`;
    const message = `Your ${reminder.title} ${subjectWord}${amountSuffix} is ${timingPhrase}. Due Date: ${dueDateReadable}.`;

    return {
      reminderId: reminder.id,
      reminderTitle: reminder.title,
      amount: reminder.amount,
      currency: reminder.currency,
      dueDate: reminder.dueDate,
      notificationDate: todayIso,
      notificationType,
      daysRemaining,
      headline,
      message,
      logId: buildNotificationLogId(reminder.id, todayIso, notificationType),
    };
  }

  // Due today (0 days remaining)
  if (daysRemaining === 0) {
    const notificationType: NotificationType = 'due_today';
    const headline = `${reminder.title} Due Today`;
    const message = `Your ${reminder.title} ${subjectWord}${amountSuffix} is due today (${dueDateReadable}).`;

    return {
      reminderId: reminder.id,
      reminderTitle: reminder.title,
      amount: reminder.amount,
      currency: reminder.currency,
      dueDate: reminder.dueDate,
      notificationDate: todayIso,
      notificationType,
      daysRemaining: 0,
      headline,
      message,
      logId: buildNotificationLogId(reminder.id, todayIso, notificationType),
    };
  }

  // Overdue (daysRemaining < 0)
  if (!settings.overdueAlertsEnabled) {
    return null;
  }

  const overdueDays = Math.abs(daysRemaining);
  const notificationType: NotificationType = 'overdue';
  const dayLabel = overdueDays === 1 ? '1 day' : `${overdueDays} days`;
  const headline = `${reminder.title} Overdue`;
  const message = `Your ${reminder.title} ${subjectWord}${amountSuffix} is overdue by ${dayLabel}. Original Due Date: ${dueDateReadable}.`;

  return {
    reminderId: reminder.id,
    reminderTitle: reminder.title,
    amount: reminder.amount,
    currency: reminder.currency,
    dueDate: reminder.dueDate,
    notificationDate: todayIso,
    notificationType,
    daysRemaining,
    headline,
    message,
    logId: buildNotificationLogId(reminder.id, todayIso, notificationType),
  };
}

/**
 * Generates the complete 8-day notification schedule preview (Day -7 through Day 0) for a reminder.
 */
export function buildSevenDaySchedulePreview(
  reminder: Pick<Reminder, 'dueDate' | 'title' | 'isPayment' | 'amount' | 'currency'>
): { date: string; label: string; daysRemaining: number }[] {
  const schedule: { date: string; label: string; daysRemaining: number }[] = [];
  const noun = reminder.isPayment ? 'Payment' : 'Reminder';
  for (let daysRemaining = 7; daysRemaining >= 0; daysRemaining--) {
    const date = addCalendarDays(reminder.dueDate, -daysRemaining);
    let label: string;
    if (daysRemaining === 0) {
      label = `${noun} due today`;
    } else if (daysRemaining === 1) {
      label = `${noun} due tomorrow`;
    } else {
      label = `${noun} due in ${daysRemaining} days`;
    }
    schedule.push({ date, label, daysRemaining });
  }
  return schedule;
}

/**
 * Classifies a reminder into a smart urgency bucket relative to todayIso.
 */
export function computeReminderBucket(
  reminder: Pick<Reminder, 'status' | 'dueDate'>,
  todayIso: string
): ReminderBucket {
  if (reminder.status === 'completed') return 'completed';
  if (reminder.status === 'cancelled') return 'cancelled';

  const days = diffCalendarDays(todayIso, reminder.dueDate);
  if (days < 0) return 'overdue';
  if (days === 0) return 'due_today';
  if (days === 1) return 'due_tomorrow';
  if (days <= 3) return 'due_in_3_days';
  if (days <= 7) return 'due_in_7_days';

  const todayYm = todayIso.slice(0, 7);
  const dueYm = reminder.dueDate.slice(0, 7);
  if (dueYm === todayYm) return 'upcoming_this_month';

  const nextMonthIso = addMonthsClamped(`${todayYm}-01`, 1);
  if (dueYm === nextMonthIso.slice(0, 7)) return 'upcoming_next_month';

  return 'later';
}

/**
 * Returns human-readable countdown text for display in reminder rows.
 */
export function formatCountdownLabel(dueDate: string, status: Reminder['status'], todayIso: string): string {
  if (status === 'completed') return 'Completed';
  if (status === 'cancelled') return 'Cancelled';
  const days = diffCalendarDays(todayIso, dueDate);
  if (days < 0) {
    const abs = Math.abs(days);
    return abs === 1 ? '1 day overdue' : `${abs} days overdue`;
  }
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days <= 7) return `Due in ${days} days`;
  return `In ${days} days`;
}
