import {
  CURRENCY_OPTIONS,
  CurrencyCode,
  NotificationType,
  Reminder,
  UserSettings,
} from '../types.ts';
import {
  addCalendarDays,
  addMonthsClamped,
  calculateNextOccurrenceDate,
  diffCalendarDays,
  formatDisplayDate,
  formatLongDate,
  formatUtcDateToIso,
  getCurrentTimeInTimezone,
  getTodayInTimezone,
  parseIsoDateToUtcMs,
} from './dateUtils.ts';

export {
  addCalendarDays,
  addMonthsClamped,
  calculateNextOccurrenceDate,
  diffCalendarDays,
  formatDisplayDate,
  formatLongDate,
  formatUtcDateToIso,
  getCurrentTimeInTimezone,
  getTodayInTimezone,
  parseIsoDateToUtcMs,
};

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
