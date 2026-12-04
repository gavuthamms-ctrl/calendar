import { describe, expect, it } from 'vitest';
import {
  computeDateAfterShift,
  formatTimelineAnchorDate,
  getMondayOfWeek,
  getTimelineEventStatus,
  getTimelineWindow,
  getWeekWindow,
  groupRemindersIntoTimelineRows,
  isWeekendIso,
  packRowEvents,
  resolveTimelineRowId,
} from '../src/lib/timelineUtils.ts';
import { CustomCategory, Reminder } from '../src/types.ts';

function makeReminder(overrides: Partial<Reminder>): Reminder {
  return {
    id: overrides.id ?? 'rem-1',
    ownerId: 'u1',
    title: overrides.title ?? 'Sample Reminder',
    description: '',
    category: overrides.category ?? 'Electricity Bill',
    isPayment: overrides.isPayment ?? true,
    amount: overrides.amount ?? 1500,
    currency: 'INR',
    dueDate: overrides.dueDate ?? '2026-12-15',
    dueTime: overrides.dueTime ?? '09:00',
    timezone: 'Asia/Kolkata',
    priority: overrides.priority ?? 'medium',
    status: overrides.status ?? 'pending',
    repeatFrequency: 'monthly',
    customIntervalDays: 0,
    recurringSeriesId: '',
    occurrenceNumber: 1,
    sevenDayReminderEnabled: true,
    notifyBrowser: true,
    notifyPush: false,
    notifyEmail: false,
    notifyInApp: true,
    notes: '',
    addToGoogleCalendar: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('timelineUtils date & grid math', () => {
  it('identifies weekends accurately for Saturday and Sunday', () => {
    expect(isWeekendIso('2026-12-12')).toBe(true); // Saturday
    expect(isWeekendIso('2026-12-13')).toBe(true); // Sunday
    expect(isWeekendIso('2026-12-14')).toBe(false); // Monday
    expect(isWeekendIso('2026-12-18')).toBe(false); // Friday
  });

  it('computes ISO Monday of week across weekdays and Sundays', () => {
    expect(getMondayOfWeek('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(getMondayOfWeek('2026-12-15')).toBe('2026-12-14'); // Tuesday
    expect(getMondayOfWeek('2026-12-20')).toBe('2026-12-14'); // Sunday -> previous Monday
    expect(getMondayOfWeek('2026-01-01')).toBe('2025-12-29'); // Cross-year Monday
  });

  it('builds a Monday-aligned timeline window with today flagged and year rollover handled', () => {
    const windowDays = getTimelineWindow('2026-12-30', '2026-12-30', 17, 3);
    expect(windowDays).toHaveLength(17);
    expect(windowDays[0].weekdayShort).toBe('Mon');
    expect(windowDays[0].iso).toBe('2026-12-21');
    expect(windowDays[windowDays.length - 1].iso).toBe('2027-01-06');

    const todayCols = windowDays.filter((d) => d.isToday);
    expect(todayCols).toHaveLength(1);
    expect(todayCols[0].iso).toBe('2026-12-30');

    const weekendCols = windowDays.filter((d) => d.isWeekend);
    expect(weekendCols.every((d) => d.weekdayShort === 'Sat' || d.weekdayShort === 'Sun')).toBe(true);
  });

  it('clamps timeline window length between 7 and 31 days', () => {
    expect(getTimelineWindow('2026-12-15', '2026-12-15', 3)).toHaveLength(7);
    expect(getTimelineWindow('2026-12-15', '2026-12-15', 60)).toHaveLength(31);
  });

  it('builds a 7-day Monday-to-Sunday week window', () => {
    const week = getWeekWindow('2026-12-17', '2026-12-15');
    expect(week).toHaveLength(7);
    expect(week[0].iso).toBe('2026-12-14');
    expect(week[0].weekdayShort).toBe('Mon');
    expect(week[6].iso).toBe('2026-12-20');
    expect(week[6].weekdayShort).toBe('Sun');
    expect(week[1].isToday).toBe(true);
  });

  it('formats anchor dates in human-readable form', () => {
    expect(formatTimelineAnchorDate('2026-12-15')).toBe('December 15, 2026');
    expect(formatTimelineAnchorDate('2026-01-05')).toBe('January 5, 2026');
  });

  it('classifies reminder timeline status into done, overdue, pending, and upcoming', () => {
    expect(getTimelineEventStatus({ status: 'completed', dueDate: '2026-12-01' }, '2026-12-15')).toBe('done');
    expect(getTimelineEventStatus({ status: 'pending', dueDate: '2026-12-14' }, '2026-12-15')).toBe('overdue');
    expect(getTimelineEventStatus({ status: 'pending', dueDate: '2026-12-15' }, '2026-12-15')).toBe('pending');
    expect(getTimelineEventStatus({ status: 'pending', dueDate: '2026-12-18' }, '2026-12-15')).toBe('pending');
    expect(getTimelineEventStatus({ status: 'pending', dueDate: '2026-12-19' }, '2026-12-15')).toBe('upcoming');
  });

  it('maps built-in categories to timeline row groups and supports custom categories', () => {
    expect(resolveTimelineRowId({ category: 'Electricity Bill', isPayment: true })).toBe('bills');
    expect(resolveTimelineRowId({ category: 'Home Loan EMI', isPayment: true })).toBe('emis');
    expect(resolveTimelineRowId({ category: 'Car Insurance', isPayment: true })).toBe('insurance');
    expect(resolveTimelineRowId({ category: 'Netflix Subscription', isPayment: true })).toBe('subscriptions');
    expect(resolveTimelineRowId({ category: 'Doctor Appointment', isPayment: false })).toBe('tasks');

    const customCats: CustomCategory[] = [
      {
        id: 'cat-1',
        ownerId: 'u1',
        name: 'Client Retainers',
        kind: 'payment',
        color: '#5B5BF0',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const rows = groupRemindersIntoTimelineRows(
      [
        makeReminder({ id: 'r1', category: 'Electricity Bill', dueDate: '2026-12-16' }),
        makeReminder({ id: 'r2', category: 'Client Retainers', dueDate: '2026-12-15' }),
        makeReminder({ id: 'r3', category: 'Electricity Bill', status: 'cancelled', dueDate: '2026-12-14' }),
      ],
      customCats
    );

    const billsRow = rows.find((r) => r.id === 'bills');
    expect(billsRow?.reminders.map((r) => r.id)).toEqual(['r1']); // cancelled excluded

    const customRow = rows.find((r) => r.label === 'Client Retainers');
    expect(customRow).toBeDefined();
    expect(customRow?.reminders.map((r) => r.id)).toEqual(['r2']);
  });

  it('packs overlapping events into distinct horizontal lanes and clamps spans at window edge', () => {
    const windowDays = getWeekWindow('2026-12-15', '2026-12-15'); // Mon Dec 14 .. Sun Dec 20 (7 cols)
    const packed = packRowEvents(
      [
        makeReminder({ id: 'a', dueDate: '2026-12-14', dueTime: '09:00' }), // col 0, span 3 -> lane 0 (ends 3)
        makeReminder({ id: 'b', dueDate: '2026-12-15', dueTime: '10:00' }), // col 1, overlaps lane 0 -> lane 1 (ends 4)
        makeReminder({ id: 'c', dueDate: '2026-12-17', dueTime: '11:00' }), // col 3, fits in lane 0 (ends 6)
        makeReminder({ id: 'd', dueDate: '2026-12-19', dueTime: '12:00' }), // col 5, clamped span 2 -> lane 1 (ends 7)
        makeReminder({ id: 'outside', dueDate: '2026-12-25', dueTime: '09:00' }), // excluded
      ],
      windowDays,
      '2026-12-15',
      3
    );

    expect(packed.laneCount).toBe(2);
    expect(packed.events.map((e) => e.reminder.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(packed.events[0]).toMatchObject({ startIndex: 0, spanCols: 3, laneIndex: 0 });
    expect(packed.events[1]).toMatchObject({ startIndex: 1, spanCols: 3, laneIndex: 1 });
    expect(packed.events[2]).toMatchObject({ startIndex: 3, spanCols: 3, laneIndex: 0 });
    expect(packed.events[3]).toMatchObject({ startIndex: 5, spanCols: 2, laneIndex: 1 });
  });

  it('computes shifted dates accurately across leap years and month boundaries', () => {
    expect(computeDateAfterShift('2028-02-28', 1)).toBe('2028-02-29'); // leap year
    expect(computeDateAfterShift('2026-02-28', 1)).toBe('2026-03-01'); // non-leap year
    expect(computeDateAfterShift('2026-03-01', -1)).toBe('2026-02-28');
    expect(computeDateAfterShift('2026-12-31', 2)).toBe('2027-01-02');
  });
});
