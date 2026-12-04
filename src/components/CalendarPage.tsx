import React, { useEffect, useMemo, useState } from 'react';
import { getDay } from 'date-fns';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Reminder, UserSettings } from '../types.ts';
import {
  addCalendarDays,
  diffCalendarDays,
  formatCurrency,
  formatDisplayDate,
} from '../lib/reminderEngine.ts';
import { getMonthGridMeta, isValidIsoDate, parseStrictIsoDate } from '../lib/dateUtils.ts';
import { ReminderRow } from './ReminderRow.tsx';

interface CalendarPageProps {
  mode: 'monthly' | 'weekly';
  reminders: Reminder[];
  settings: UserSettings;
  todayIso: string;
  initialSelectedDate?: string;
  onAddOnDate: (isoDate: string) => void;
  onComplete: (reminder: Reminder) => void | Promise<void>;
  onReopen: (reminder: Reminder) => void | Promise<void>;
  onEdit: (reminder: Reminder) => void;
  onDelete: (reminder: Reminder) => void | Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => void | Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => void | Promise<void>;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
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

function getReminderColorClass(reminder: Reminder, todayIso: string): string {
  if (reminder.status === 'completed') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  }
  const d = diffCalendarDays(todayIso, reminder.dueDate);
  if (d < 0) return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
  if (d <= 3) return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
  return 'bg-blue-500/15 text-blue-700 dark:text-blue-300';
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  mode,
  reminders,
  settings,
  todayIso,
  initialSelectedDate,
  onAddOnDate,
  onComplete,
  onReopen,
  onEdit,
  onDelete,
  onPostpone,
  onSnooze,
}) => {
  const [selectedDate, setSelectedDate] = useState(initialSelectedDate || todayIso);
  const [viewYear, setViewYear] = useState(() => Number((initialSelectedDate || todayIso).slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number((initialSelectedDate || todayIso).slice(5, 7)) - 1);
  const [weekAnchorIso, setWeekAnchorIso] = useState(initialSelectedDate || todayIso);
  const [categoryFilter, setCategoryFilter] = useState('all');

  useEffect(() => {
    if (initialSelectedDate && isValidIsoDate(initialSelectedDate)) {
      setSelectedDate(initialSelectedDate);
      setViewYear(Number(initialSelectedDate.slice(0, 4)));
      setViewMonth(Number(initialSelectedDate.slice(5, 7)) - 1);
      setWeekAnchorIso(initialSelectedDate);
    }
  }, [initialSelectedDate]);

  const categories = useMemo(
    () => Array.from(new Set(reminders.map((r) => r.category))).sort(),
    [reminders]
  );

  const filteredReminders = useMemo(
    () =>
      categoryFilter === 'all'
        ? reminders
        : reminders.filter((r) => r.category === categoryFilter),
    [reminders, categoryFilter]
  );

  const remindersByDate = useMemo(() => {
    const map = new Map<string, Reminder[]>();
    for (const r of filteredReminders) {
      const list = map.get(r.dueDate) ?? [];
      list.push(r);
      map.set(r.dueDate, list);
    }
    return map;
  }, [filteredReminders]);

  const selectedDayReminders = useMemo(
    () => remindersByDate.get(selectedDate) ?? [],
    [remindersByDate, selectedDate]
  );

  // Monthly grid math via date-fns
  const { firstWeekday: firstDayOfWeek, daysInMonth } = getMonthGridMeta(viewYear, viewMonth);

  const monthTotalAmount = useMemo(() => {
    const ym = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    return filteredReminders
      .filter((r) => r.dueDate.startsWith(ym) && r.isPayment)
      .reduce((acc, r) => acc + r.amount, 0);
  }, [filteredReminders, viewYear, viewMonth]);

  // Weekly grid math (Sunday to Saturday containing weekAnchorIso)
  const weekDays = useMemo(() => {
    const dow = getDay(parseStrictIsoDate(weekAnchorIso));
    const startIso = addCalendarDays(weekAnchorIso, -dow);
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addCalendarDays(startIso, i);
      return {
        iso,
        weekday: WEEKDAY_NAMES[i],
        dayNum: Number(iso.slice(8, 10)),
        items: remindersByDate.get(iso) ?? [],
      };
    });
  }, [weekAnchorIso, remindersByDate]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {mode === 'monthly' ? 'Monthly Calendar' : 'Weekly Planner'}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {mode === 'monthly'
              ? 'Navigate across months and years, inspect date-wise obligations, and schedule directly.'
              : 'Plan your 7-day timeline and stay ahead of due-soon bills and appointments.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter calendar by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onAddOnDate(selectedDate)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add on {formatDisplayDate(selectedDate, settings.dateFormat)}
          </button>
        </div>
      </div>

      {/* Explicit Semantic Legend (Color + Text, never color-only) */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
            Upcoming
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
            Due Soon (0–3 days)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
            Overdue
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
            Completed
          </span>
        </div>
        {mode === 'monthly' && (
          <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
            Month Payment Volume: <strong>{formatCurrency(monthTotalAmount, settings.currency)}</strong>
          </div>
        )}
      </div>

      {mode === 'monthly' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={goPrevMonth}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                aria-label="Select month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-mono font-semibold text-slate-900 dark:text-slate-100"
              >
                {Array.from({ length: 11 }, (_, i) => Number(todayIso.slice(0, 4)) - 3 + i).map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={goNextMonth}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setViewYear(Number(todayIso.slice(0, 4)));
                setViewMonth(Number(todayIso.slice(5, 7)) - 1);
                setSelectedDate(todayIso);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Today
            </button>
          </div>

          <div className="grid grid-cols-7 border-b border-slate-100 dark:border-slate-800 text-center text-xs font-medium text-slate-500 dark:text-slate-400">
            {WEEKDAY_NAMES.map((day) => (
              <div key={day} className="py-2.5">
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {Array.from({ length: firstDayOfWeek }).map((_, i) => (
              <div
                key={`blank-${i}`}
                className="min-h-[82px] sm:min-h-[104px] border-r border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-950/30"
              />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayItems = remindersByDate.get(iso) ?? [];
              const isToday = iso === todayIso;
              const isSelected = iso === selectedDate;

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedDate(iso)}
                  className={`min-h-[82px] sm:min-h-[104px] p-1.5 sm:p-2 text-left align-top border-r border-b border-slate-100 dark:border-slate-800/80 transition-colors cursor-pointer flex flex-col ${
                    isSelected
                      ? 'bg-blue-50/70 dark:bg-blue-950/40 ring-1 ring-inset ring-blue-500'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-xs font-mono tabular-nums ${
                        isToday
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {day}
                    </span>
                    {dayItems.length > 0 && (
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        {dayItems.length}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 space-y-1 overflow-hidden w-full">
                    {dayItems.slice(0, 3).map((item) => (
                      <div
                        key={item.id}
                        className={`px-1.5 py-0.5 rounded text-[10px] sm:text-[11px] font-medium truncate ${getReminderColorClass(
                          item,
                          todayIso
                        )}`}
                      >
                        {item.title}
                      </div>
                    ))}
                    {dayItems.length > 3 && (
                      <div className="text-[10px] text-slate-400 pl-1">+{dayItems.length - 3} more</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        /* Weekly Planner Grid */
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWeekAnchorIso(addCalendarDays(weekAnchorIso, -7))}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Previous week"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatDisplayDate(weekDays[0].iso, settings.dateFormat)} —{' '}
                {formatDisplayDate(weekDays[6].iso, settings.dateFormat)}
              </span>
              <button
                type="button"
                onClick={() => setWeekAnchorIso(addCalendarDays(weekAnchorIso, 7))}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Next week"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setWeekAnchorIso(todayIso);
                setSelectedDate(todayIso);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              This Week
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
            {weekDays.map((day) => {
              const isToday = day.iso === todayIso;
              const isSelected = day.iso === selectedDate;
              return (
                <div
                  key={day.iso}
                  onClick={() => setSelectedDate(day.iso)}
                  className={`rounded-xl border p-3 cursor-pointer transition-colors min-h-[180px] flex flex-col ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {day.weekday}
                      </div>
                      <div
                        className={`text-base font-bold font-mono tabular-nums ${
                          isToday ? 'text-blue-600 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {day.dayNum}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddOnDate(day.iso);
                      }}
                      className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      aria-label={`Add reminder on ${day.iso}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="mt-2 space-y-1.5 flex-1">
                    {day.items.length === 0 ? (
                      <div className="text-[11px] text-slate-400 pt-2">Clear</div>
                    ) : (
                      day.items.map((item) => (
                        <div
                          key={item.id}
                          className={`px-2 py-1 rounded-md text-xs ${getReminderColorClass(item, todayIso)}`}
                        >
                          <div className="font-medium truncate">{item.title}</div>
                          <div className="text-[10px] font-mono tabular-nums opacity-80">
                            {item.dueTime}
                            {item.isPayment && item.amount > 0
                              ? ` · ${formatCurrency(item.amount, item.currency)}`
                              : ''}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Day Schedule Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Schedule for {formatDisplayDate(selectedDate, settings.dateFormat)}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedDayReminders.length} reminder{selectedDayReminders.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onAddOnDate(selectedDate)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New on this date
          </button>
        </div>

        {selectedDayReminders.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Nothing scheduled for this date yet.
          </div>
        ) : (
          <div>
            {selectedDayReminders.map((rem) => (
              <ReminderRow
                key={rem.id}
                reminder={rem}
                todayIso={todayIso}
                dateFormat={settings.dateFormat}
                onComplete={onComplete}
                onReopen={onReopen}
                onEdit={onEdit}
                onDelete={onDelete}
                onPostpone={onPostpone}
                onSnooze={onSnooze}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
