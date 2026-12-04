import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  addMonthsClamped,
  calculateNextOccurrenceDate,
  computeEventStartEnd,
  DEFAULT_TIMEZONE,
  diffCalendarDays,
  formatDisplayDate,
  formatMonthLabel,
  getMonthGridMeta,
  getTimezoneOffsetString,
  getTodayInTimezone,
  isValidIanaTimezone,
  isValidIsoDate,
  isValidTimeHHmm,
  parseGoogleEventStart,
  parseStrictIsoDate,
  resolveSafeTimezone,
} from '../src/lib/dateUtils.ts';
import { evaluateSevenDayReminder } from '../src/lib/reminderEngine.ts';
import { DEFAULT_USER_SETTINGS, Reminder } from '../src/types.ts';

const baseReminder: Reminder = {
  id: 'rem_tz_test',
  ownerId: 'user_1',
  title: 'Rent Payment',
  description: '',
  category: 'Home Rent',
  isPayment: true,
  amount: 15000,
  currency: 'INR',
  dueDate: '2026-06-15',
  dueTime: '09:00',
  timezone: 'Asia/Kolkata',
  priority: 'high',
  status: 'pending',
  repeatFrequency: 'monthly',
  customIntervalDays: 0,
  recurringSeriesId: 'ser_tz',
  occurrenceNumber: 1,
  sevenDayReminderEnabled: true,
  notifyBrowser: true,
  notifyPush: false,
  notifyEmail: false,
  notifyInApp: true,
  notes: '',
};

describe('Strict ISO Date, Time & IANA Timezone Validation', () => {
  it('accepts valid calendar dates and rejects impossible rollover dates', () => {
    expect(isValidIsoDate('2026-06-15')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true); // Leap year

    expect(isValidIsoDate('2026-02-29')).toBe(false); // Non-leap year
    expect(isValidIsoDate('2026-02-31')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('26-06-15')).toBe(false);
    expect(() => parseStrictIsoDate('2026-02-31')).toThrow(/Invalid calendar date/);
  });

  it('validates 24-hour HH:mm wall-clock times strictly', () => {
    expect(isValidTimeHHmm('00:00')).toBe(true);
    expect(isValidTimeHHmm('09:30')).toBe(true);
    expect(isValidTimeHHmm('23:59')).toBe(true);

    expect(isValidTimeHHmm('24:00')).toBe(false);
    expect(isValidTimeHHmm('9:30')).toBe(false);
    expect(isValidTimeHHmm('12:60')).toBe(false);
  });

  it('validates IANA timezones and falls back safely to Asia/Kolkata', () => {
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
    expect(isValidIanaTimezone('UTC')).toBe(true);
    expect(isValidIanaTimezone('Mars/Olympus')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);

    expect(resolveSafeTimezone('America/Los_Angeles')).toBe('America/Los_Angeles');
    expect(resolveSafeTimezone('Invalid/Zone')).toBe(DEFAULT_TIMEZONE);
    expect(resolveSafeTimezone(undefined)).toBe(DEFAULT_TIMEZONE);
  });
});

describe('Month-End Clamping, Leap Years & Recurrence Arithmetic', () => {
  it('clamps month-end dates without overflowing into the following month', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29'); // Leap year
    expect(addMonthsClamped('2026-03-31', 1)).toBe('2026-04-30');
    expect(addMonthsClamped('2026-08-31', 1)).toBe('2026-09-30');
  });

  it('handles leap-year yearly recurrence and postpone +1 day across boundaries', () => {
    expect(calculateNextOccurrenceDate('2028-02-29', 'yearly')).toBe('2029-02-28');
    expect(calculateNextOccurrenceDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(calculateNextOccurrenceDate('2026-11-30', 'quarterly')).toBe('2027-02-28');
    expect(calculateNextOccurrenceDate('2026-08-31', 'half-yearly')).toBe('2027-02-28');
    expect(calculateNextOccurrenceDate('2026-12-31', 'daily')).toBe('2027-01-01');
    expect(calculateNextOccurrenceDate('2026-12-31', 'weekly')).toBe('2027-01-07');
    expect(calculateNextOccurrenceDate('2026-06-15', 'custom', 10)).toBe('2026-06-25');
    expect(calculateNextOccurrenceDate('2026-06-15', 'none')).toBeNull();

    // Postpone +1 day across non-leap Feb, leap Feb, and year-end
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addCalendarDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addCalendarDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('computes exact calendar grid metadata and display formats', () => {
    // Feb 2028 has 29 days; Feb 2026 has 28 days
    expect(getMonthGridMeta(2028, 1).daysInMonth).toBe(29);
    expect(getMonthGridMeta(2026, 1).daysInMonth).toBe(28);
    expect(formatMonthLabel(2026, 4)).toBe('May 2026');
    expect(formatDisplayDate('2026-06-15', 'DD MMM YYYY')).toBe('15 Jun 2026');
    expect(formatDisplayDate('2026-06-15', 'YYYY-MM-DD')).toBe('2026-06-15');
    expect(formatDisplayDate('2026-06-15', 'MM/DD/YYYY')).toBe('06/15/2026');
    expect(formatDisplayDate('2026-06-15', 'DD/MM/YYYY')).toBe('15/06/2026');
  });
});

describe('Timezone-Aware Today, Overdue, 7-Day Window & DST Handling', () => {
  it('evaluates Asia/Kolkata midnight independently of device timezone', () => {
    // 2026-06-14T18:29:59Z is 2026-06-14 23:59:59 IST
    const beforeIstMidnight = new Date('2026-06-14T18:29:59Z');
    // 2026-06-14T18:30:00Z is 2026-06-15 00:00:00 IST
    const atIstMidnight = new Date('2026-06-14T18:30:00Z');

    expect(getTodayInTimezone('Asia/Kolkata', beforeIstMidnight)).toBe('2026-06-14');
    expect(getTodayInTimezone('Asia/Kolkata', atIstMidnight)).toBe('2026-06-15');
    // Same UTC instant is still June 14 in America/Los_Angeles
    expect(getTodayInTimezone('America/Los_Angeles', atIstMidnight)).toBe('2026-06-14');
  });

  it('triggers exact 7-day countdown boundaries (Day 8 none, Days 7..0 active, Day -1 overdue)', () => {
    expect(diffCalendarDays('2026-06-07', '2026-06-15')).toBe(8);
    expect(evaluateSevenDayReminder(baseReminder, '2026-06-07', DEFAULT_USER_SETTINGS)).toBeNull();

    const day7 = evaluateSevenDayReminder(baseReminder, '2026-06-08', DEFAULT_USER_SETTINGS);
    expect(day7?.daysRemaining).toBe(7);
    expect(day7?.notificationType).toBe('countdown_7');

    const day1 = evaluateSevenDayReminder(baseReminder, '2026-06-14', DEFAULT_USER_SETTINGS);
    expect(day1?.daysRemaining).toBe(1);
    expect(day1?.notificationType).toBe('countdown_1');

    const dueToday = evaluateSevenDayReminder(baseReminder, '2026-06-15', DEFAULT_USER_SETTINGS);
    expect(dueToday?.daysRemaining).toBe(0);
    expect(dueToday?.notificationType).toBe('due_today');

    const overdue = evaluateSevenDayReminder(baseReminder, '2026-06-16', DEFAULT_USER_SETTINGS);
    expect(overdue?.daysRemaining).toBe(-1);
    expect(overdue?.notificationType).toBe('overdue');
  });

  it('computes DST-aware RFC3339 offsets and parses Google Calendar start objects accurately', () => {
    expect(getTimezoneOffsetString('2026-06-15', '09:00', 'Asia/Kolkata')).toBe('+05:30');
    expect(getTimezoneOffsetString('2026-01-15', '09:00', 'America/New_York')).toBe('-05:00');
    expect(getTimezoneOffsetString('2026-07-15', '09:00', 'America/New_York')).toBe('-04:00');

    const dstSpring = computeEventStartEnd('2026-03-08', '01:45', 'America/New_York', 30);
    // 01:45 EST + 30m crosses US spring-forward -> 03:15 EDT
    expect(dstSpring.start.dateTime).toBe('2026-03-08T01:45:00-05:00');
    expect(dstSpring.end.dateTime).toBe('2026-03-08T03:15:00-04:00');

    expect(
      parseGoogleEventStart(
        { dateTime: '2026-06-15T14:30:00+05:30', timeZone: 'Asia/Kolkata' },
        'Asia/Kolkata'
      )
    ).toEqual({ dueDate: '2026-06-15', dueTime: '14:30' });

    expect(parseGoogleEventStart({ date: '2026-06-20' }, 'Asia/Kolkata')).toEqual({
      dueDate: '2026-06-20',
      dueTime: '09:00',
    });
  });
});
