import { format, getDay } from 'date-fns';
import { CustomCategory, Reminder } from '../types.ts';
import {
  addCalendarDays,
  diffCalendarDays,
  isValidIsoDate,
  parseStrictIsoDate,
} from './dateUtils.ts';

export type TimelineViewMode = 'day' | 'week' | 'month' | 'timeline';

export type TimelineEventStatus = 'done' | 'overdue' | 'pending' | 'upcoming';

export interface TimelineDayColumn {
  iso: string;
  dayNumber: number;
  weekdayShort: string;
  monthShort: string;
  isWeekend: boolean;
  isToday: boolean;
}

export type TimelineRowIconKey =
  | 'bills'
  | 'emis'
  | 'insurance'
  | 'subscriptions'
  | 'tasks';

export type TimelineAccentTone = 'indigo' | 'emerald' | 'sky' | 'amber' | 'rose';

export interface TimelineRowGroup {
  id: string;
  label: string;
  subtitle: string;
  iconKey: TimelineRowIconKey;
  accentTone: TimelineAccentTone;
  reminders: Reminder[];
}

export interface PackedTimelineEvent {
  reminder: Reminder;
  startIndex: number;
  spanCols: number;
  laneIndex: number;
  status: TimelineEventStatus;
}

const ROW_DEFINITIONS: Omit<TimelineRowGroup, 'reminders'>[] = [
  {
    id: 'bills',
    label: 'Bills & Utilities',
    subtitle: 'Electricity, Water, Internet',
    iconKey: 'bills',
    accentTone: 'emerald',
  },
  {
    id: 'emis',
    label: 'EMIs & Credit',
    subtitle: 'Loans, Cards, Rent',
    iconKey: 'emis',
    accentTone: 'indigo',
  },
  {
    id: 'insurance',
    label: 'Insurance & Tax',
    subtitle: 'Policies & Renewals',
    iconKey: 'insurance',
    accentTone: 'amber',
  },
  {
    id: 'subscriptions',
    label: 'Subscriptions',
    subtitle: 'Recurring Plans & Mobile',
    iconKey: 'subscriptions',
    accentTone: 'sky',
  },
  {
    id: 'tasks',
    label: 'Personal & Tasks',
    subtitle: 'Appointments & Activities',
    iconKey: 'tasks',
    accentTone: 'indigo',
  },
];

/**
 * Returns true if the ISO YYYY-MM-DD date falls on Saturday (6) or Sunday (0).
 */
export function isWeekendIso(isoDate: string): boolean {
  const dow = getDay(parseStrictIsoDate(isoDate));
  return dow === 0 || dow === 6;
}

/**
 * Computes the Monday (ISO week start) on or before the given ISO date.
 */
export function getMondayOfWeek(isoDate: string): string {
  const dow = getDay(parseStrictIsoDate(isoDate));
  const offset = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(isoDate, offset);
}

/**
 * Builds an ordered list of consecutive calendar days for the Planned Timeline.
 * Starts on the Monday on or before (anchorIso - leadDays) so Today sits prominently
 * inside the viewport with crisp Mon–Fri + hatched Sat–Sun visual rhythm.
 */
export function getTimelineWindow(
  anchorIso: string,
  todayIso: string,
  numDays: number = 17,
  leadDays: number = 3
): TimelineDayColumn[] {
  const safeAnchor = isValidIsoDate(anchorIso) ? anchorIso : todayIso;
  const startIso = getMondayOfWeek(addCalendarDays(safeAnchor, -leadDays));
  const count = Math.max(7, Math.min(31, Math.floor(numDays)));

  return Array.from({ length: count }, (_, idx) => {
    const iso = addCalendarDays(startIso, idx);
    const parsed = parseStrictIsoDate(iso);
    const dow = getDay(parsed);
    return {
      iso,
      dayNumber: Number(iso.slice(8, 10)),
      weekdayShort: format(parsed, 'EEE'),
      monthShort: format(parsed, 'MMM'),
      isWeekend: dow === 0 || dow === 6,
      isToday: iso === todayIso,
    };
  });
}

/**
 * Builds a Monday–Sunday 7-day window containing anchorIso.
 */
export function getWeekWindow(anchorIso: string, todayIso: string): TimelineDayColumn[] {
  const safeAnchor = isValidIsoDate(anchorIso) ? anchorIso : todayIso;
  const monday = getMondayOfWeek(safeAnchor);
  return Array.from({ length: 7 }, (_, idx) => {
    const iso = addCalendarDays(monday, idx);
    const parsed = parseStrictIsoDate(iso);
    const dow = getDay(parsed);
    return {
      iso,
      dayNumber: Number(iso.slice(8, 10)),
      weekdayShort: format(parsed, 'EEE'),
      monthShort: format(parsed, 'MMM'),
      isWeekend: dow === 0 || dow === 6,
      isToday: iso === todayIso,
    };
  });
}

/**
 * Formats an ISO date as "December 15, 2026" for the Planned Timeline date selector.
 */
export function formatTimelineAnchorDate(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  return format(parseStrictIsoDate(isoDate), 'MMMM d, yyyy');
}

/**
 * Maps a reminder into one of the four clear UI status chip states.
 */
export function getTimelineEventStatus(
  reminder: Pick<Reminder, 'status' | 'dueDate'>,
  todayIso: string
): TimelineEventStatus {
  if (reminder.status === 'completed') return 'done';
  const diff = diffCalendarDays(todayIso, reminder.dueDate);
  if (diff < 0) return 'overdue';
  if (diff <= 3) return 'pending';
  return 'upcoming';
}

/**
 * Assigns any reminder category string into one of the primary Timeline row groups.
 */
export function resolveTimelineRowId(reminder: Pick<Reminder, 'category' | 'isPayment'>): string {
  const cat = (reminder.category || '').toLowerCase();
  if (
    cat.includes('electricity') ||
    cat.includes('water') ||
    cat.includes('internet') ||
    cat.includes('bill') ||
    cat.includes('utilit')
  ) {
    return 'bills';
  }
  if (
    cat.includes('emi') ||
    cat.includes('loan') ||
    cat.includes('credit') ||
    cat.includes('rent')
  ) {
    return 'emis';
  }
  if (cat.includes('insurance') || cat.includes('tax') || cat.includes('vehicle')) {
    return 'insurance';
  }
  if (cat.includes('subscription') || cat.includes('mobile') || cat.includes('recharge')) {
    return 'subscriptions';
  }
  if (reminder.isPayment && cat.includes('payment')) {
    return 'bills';
  }
  return 'tasks';
}

/**
 * Groups reminders into clean timeline rows, including custom categories when present.
 */
export function groupRemindersIntoTimelineRows(
  reminders: Reminder[],
  customCategories: CustomCategory[] = []
): TimelineRowGroup[] {
  const customNames = new Set(customCategories.map((c) => c.name));
  const grouped = new Map<string, TimelineRowGroup>();

  for (const def of ROW_DEFINITIONS) {
    grouped.set(def.id, { ...def, reminders: [] });
  }

  for (const rem of reminders) {
    if (rem.status === 'cancelled') continue;
    if (customNames.has(rem.category)) {
      const customId = `custom_${rem.category.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      if (!grouped.has(customId)) {
        const meta = customCategories.find((c) => c.name === rem.category);
        grouped.set(customId, {
          id: customId,
          label: rem.category,
          subtitle: meta?.kind === 'payment' ? 'Custom Payment Group' : 'Custom Activity Group',
          iconKey: meta?.kind === 'payment' ? 'bills' : 'tasks',
          accentTone: meta?.kind === 'payment' ? 'emerald' : 'sky',
          reminders: [],
        });
      }
      grouped.get(customId)!.reminders.push(rem);
      continue;
    }

    const rowId = resolveTimelineRowId(rem);
    grouped.get(rowId)!.reminders.push(rem);
  }

  // Sort reminders inside each row chronologically
  for (const row of grouped.values()) {
    row.reminders.sort((a, b) => {
      const cmp = a.dueDate.localeCompare(b.dueDate);
      return cmp !== 0 ? cmp : a.dueTime.localeCompare(b.dueTime);
    });
  }

  return Array.from(grouped.values());
}

/**
 * Packs a row's reminders onto non-overlapping horizontal lanes within the visible day columns.
 * Bars span up to `preferredSpan` columns (default 3) so titles + status chips remain legible
 * without colliding with adjacent events.
 */
export function packRowEvents(
  reminders: Reminder[],
  windowDays: TimelineDayColumn[],
  todayIso: string,
  preferredSpan: number = 3
): { events: PackedTimelineEvent[]; laneCount: number } {
  if (windowDays.length === 0 || reminders.length === 0) {
    return { events: [], laneCount: 1 };
  }

  const indexByIso = new Map<string, number>();
  windowDays.forEach((col, i) => indexByIso.set(col.iso, i));

  const visibleReminders = reminders
    .filter((r) => indexByIso.has(r.dueDate))
    .sort((a, b) => {
      const cmp = a.dueDate.localeCompare(b.dueDate);
      return cmp !== 0 ? cmp : a.dueTime.localeCompare(b.dueTime);
    });

  // Track next available column index for each horizontal lane
  const laneEndCols: number[] = [];
  const packed: PackedTimelineEvent[] = [];

  for (const rem of visibleReminders) {
    const startIndex = indexByIso.get(rem.dueDate)!;
    const maxSpan = Math.max(1, windowDays.length - startIndex);
    const spanCols = Math.min(preferredSpan, maxSpan);

    let chosenLane = laneEndCols.findIndex((endCol) => endCol <= startIndex);
    if (chosenLane === -1) {
      chosenLane = laneEndCols.length;
      laneEndCols.push(startIndex + spanCols);
    } else {
      laneEndCols[chosenLane] = startIndex + spanCols;
    }

    packed.push({
      reminder: rem,
      startIndex,
      spanCols,
      laneIndex: chosenLane,
      status: getTimelineEventStatus(rem, todayIso),
    });
  }

  return {
    events: packed,
    laneCount: Math.max(1, laneEndCols.length),
  };
}

/**
 * Computes the destination ISO date after shifting a reminder by a signed delta of days.
 */
export function computeDateAfterShift(originalIso: string, deltaDays: number): string {
  return addCalendarDays(originalIso, Math.trunc(deltaDays));
}
