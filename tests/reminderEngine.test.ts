import { describe, expect, it } from 'vitest';
import {
  addMonthsClamped,
  buildNotificationLogId,
  buildSevenDaySchedulePreview,
  calculateNextOccurrenceDate,
  computeReminderBucket,
  diffCalendarDays,
  evaluateSevenDayReminder,
  formatCurrency,
  formatDisplayDate,
  getTodayInTimezone,
} from '../src/lib/reminderEngine.ts';
import type { Reminder, UserSettings } from '../src/types.ts';

const baseSettings: Pick<
  UserSettings,
  'sevenDayReminderEnabled' | 'dailyNotificationEnabled' | 'overdueAlertsEnabled'
> = {
  sevenDayReminderEnabled: true,
  dailyNotificationEnabled: true,
  overdueAlertsEnabled: true,
};

const licReminder: Pick<
  Reminder,
  'id' | 'title' | 'isPayment' | 'amount' | 'currency' | 'dueDate' | 'status' | 'sevenDayReminderEnabled'
> = {
  id: 'rem_lic2026',
  title: 'LIC Insurance',
  isPayment: true,
  amount: 12000,
  currency: 'INR',
  dueDate: '2026-12-15',
  status: 'pending',
  sevenDayReminderEnabled: true,
};

describe('MyReminder Seven-Day Automatic Reminder Engine', () => {
  it('does NOT send any notification before the 7-day window (e.g., 8 days prior)', () => {
    const res = evaluateSevenDayReminder(licReminder, '2026-12-07', baseSettings);
    expect(res).toBeNull();
  });

  it('generates exact daily countdown alerts from 8 Dec (7 days) through 15 Dec (due today)', () => {
    const expected: [string, string, string][] = [
      ['2026-12-08', 'countdown_7', 'due in 7 days'],
      ['2026-12-09', 'countdown_6', 'due in 6 days'],
      ['2026-12-10', 'countdown_5', 'due in 5 days'],
      ['2026-12-11', 'countdown_4', 'due in 4 days'],
      ['2026-12-12', 'countdown_3', 'due in 3 days'],
      ['2026-12-13', 'countdown_2', 'due in 2 days'],
      ['2026-12-14', 'countdown_1', 'due tomorrow'],
      ['2026-12-15', 'due_today', 'due today'],
    ];

    for (const [date, expectedType, phrase] of expected) {
      const alert = evaluateSevenDayReminder(licReminder, date, baseSettings);
      expect(alert).not.toBeNull();
      expect(alert!.notificationType).toBe(expectedType);
      expect(alert!.message).toContain(phrase);
      expect(alert!.message).toContain('LIC Insurance');
      expect(alert!.message).toContain('12,000');
    }
  });

  it('prevents duplicate notifications with deterministic log IDs across restarts and devices', () => {
    const id1 = buildNotificationLogId('rem_lic2026', '2026-12-12', 'countdown_3');
    const id2 = buildNotificationLogId('rem_lic2026', '2026-12-12', 'countdown_3');
    const idNextDay = buildNotificationLogId('rem_lic2026', '2026-12-13', 'countdown_2');

    expect(id1).toBe('rem_lic2026_2026-12-12_countdown_3');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(idNextDay);
  });

  it('stops all notifications once reminder is completed or cancelled', () => {
    expect(
      evaluateSevenDayReminder({ ...licReminder, status: 'completed' }, '2026-12-12', baseSettings)
    ).toBeNull();
    expect(
      evaluateSevenDayReminder({ ...licReminder, status: 'cancelled' }, '2026-12-15', baseSettings)
    ).toBeNull();
  });

  it('respects sevenDayReminderEnabled toggle while still alerting on due date', () => {
    const disabledSettings = { ...baseSettings, sevenDayReminderEnabled: false };
    expect(evaluateSevenDayReminder(licReminder, '2026-12-12', disabledSettings)).toBeNull();
    const dueAlert = evaluateSevenDayReminder(licReminder, '2026-12-15', disabledSettings);
    expect(dueAlert?.notificationType).toBe('due_today');
  });

  it('triggers overdue alerts after due date and respects overdueAlertsEnabled preference', () => {
    const overdue = evaluateSevenDayReminder(licReminder, '2026-12-18', baseSettings);
    expect(overdue).not.toBeNull();
    expect(overdue!.notificationType).toBe('overdue');
    expect(overdue!.message).toContain('overdue by 3 days');

    const muted = evaluateSevenDayReminder(licReminder, '2026-12-18', {
      ...baseSettings,
      overdueAlertsEnabled: false,
    });
    expect(muted).toBeNull();
  });

  it('builds a full 8-day schedule preview from -7 days to due date', () => {
    const schedule = buildSevenDaySchedulePreview(licReminder);
    expect(schedule).toHaveLength(8);
    expect(schedule[0]).toEqual({ date: '2026-12-08', label: 'Payment due in 7 days', daysRemaining: 7 });
    expect(schedule[6]).toEqual({ date: '2026-12-14', label: 'Payment due tomorrow', daysRemaining: 1 });
    expect(schedule[7]).toEqual({ date: '2026-12-15', label: 'Payment due today', daysRemaining: 0 });
  });
});

describe('Recurring Reminder Date Math (Month-End & Leap Year Safety)', () => {
  it('handles daily, weekly, quarterly, half-yearly, yearly, and custom intervals', () => {
    expect(calculateNextOccurrenceDate('2026-12-15', 'none')).toBeNull();
    expect(calculateNextOccurrenceDate('2026-12-15', 'daily')).toBe('2026-12-16');
    expect(calculateNextOccurrenceDate('2026-12-15', 'weekly')).toBe('2026-12-22');
    expect(calculateNextOccurrenceDate('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(calculateNextOccurrenceDate('2026-12-15', 'quarterly')).toBe('2027-03-15');
    expect(calculateNextOccurrenceDate('2026-12-15', 'half-yearly')).toBe('2027-06-15');
    expect(calculateNextOccurrenceDate('2026-12-15', 'yearly')).toBe('2027-12-15');
    expect(calculateNextOccurrenceDate('2026-12-15', 'custom', 45)).toBe('2027-01-29');
  });

  it('clamps month-end dates accurately for non-leap and leap February', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29'); // 2028 is a leap year
    expect(calculateNextOccurrenceDate('2028-02-29', 'yearly')).toBe('2029-02-28');
  });
});

describe('Timezone, Smart Bucketing & Formatting', () => {
  it('resolves different local calendar dates for the same UTC instant across timezones', () => {
    // 2026-12-14T20:00:00Z is Dec 15 01:30 in Asia/Kolkata, but Dec 14 12:00 in America/Los_Angeles
    const instant = new Date('2026-12-14T20:00:00Z');
    expect(getTodayInTimezone('Asia/Kolkata', instant)).toBe('2026-12-15');
    expect(getTodayInTimezone('America/Los_Angeles', instant)).toBe('2026-12-14');
  });

  it('classifies smart reminder buckets accurately', () => {
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-10' }, '2026-12-12')).toBe('overdue');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-12' }, '2026-12-12')).toBe('due_today');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-13' }, '2026-12-12')).toBe('due_tomorrow');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-15' }, '2026-12-12')).toBe('due_in_3_days');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-18' }, '2026-12-12')).toBe('due_in_7_days');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2026-12-28' }, '2026-12-12')).toBe('upcoming_this_month');
    expect(computeReminderBucket({ status: 'pending', dueDate: '2027-01-10' }, '2026-12-12')).toBe('upcoming_next_month');
    expect(computeReminderBucket({ status: 'completed', dueDate: '2026-12-10' }, '2026-12-12')).toBe('completed');
  });

  it('formats INR currency, display dates, and calendar day differences correctly', () => {
    expect(formatCurrency(12000, 'INR')).toContain('12,000');
    expect(formatDisplayDate('2026-12-15', 'DD MMM YYYY')).toBe('15 Dec 2026');
    expect(formatDisplayDate('2026-12-15', 'DD/MM/YYYY')).toBe('15/12/2026');
    expect(diffCalendarDays('2026-12-08', '2026-12-15')).toBe(7);
  });
});
