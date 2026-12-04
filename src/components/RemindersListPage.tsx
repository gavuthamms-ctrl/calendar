import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { CustomCategory, DEFAULT_REMINDER_CATEGORIES, Reminder, UserSettings } from '../types.ts';
import { computeReminderBucket, diffCalendarDays } from '../lib/reminderEngine.ts';
import { ReminderRow } from './ReminderRow.tsx';

export type RemindersViewMode = 'all' | 'upcoming' | 'overdue' | 'completed';

interface RemindersListPageProps {
  mode: RemindersViewMode;
  reminders: Reminder[];
  settings: UserSettings;
  customCategories: CustomCategory[];
  todayIso: string;
  globalSearch: string;
  onAddNew: () => void;
  onComplete: (reminder: Reminder) => void | Promise<void>;
  onReopen: (reminder: Reminder) => void | Promise<void>;
  onEdit: (reminder: Reminder) => void;
  onDelete: (reminder: Reminder) => void | Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => void | Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => void | Promise<void>;
}

type FilterChip =
  | 'all'
  | 'today'
  | 'tomorrow'
  | 'this_week'
  | 'this_month'
  | 'next_month'
  | 'high_priority'
  | 'pending'
  | 'overdue'
  | 'completed';

const FILTER_OPTIONS: { id: FilterChip; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'this_week', label: 'This Week' },
  { id: 'this_month', label: 'This Month' },
  { id: 'next_month', label: 'Next Month' },
  { id: 'high_priority', label: 'High Priority' },
  { id: 'pending', label: 'Pending' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'completed', label: 'Completed' },
];

export const RemindersListPage: React.FC<RemindersListPageProps> = ({
  mode,
  reminders,
  settings,
  customCategories,
  todayIso,
  globalSearch,
  onAddNew,
  onComplete,
  onReopen,
  onEdit,
  onDelete,
  onPostpone,
  onSnooze,
}) => {
  const [localSearch, setLocalSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterChip>('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState('');

  const allCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_REMINDER_CATEGORIES);
    customCategories.forEach((c) => set.add(c.name));
    reminders.forEach((r) => set.add(r.category));
    return Array.from(set).sort();
  }, [customCategories, reminders]);

  const effectiveSearch = (localSearch || globalSearch).trim().toLowerCase();

  const filteredReminders = useMemo(() => {
    return reminders.filter((r) => {
      // Base page mode filter
      const days = diffCalendarDays(todayIso, r.dueDate);
      if (mode === 'upcoming' && (r.status !== 'pending' || days < 0)) return false;
      if (mode === 'overdue' && (r.status !== 'pending' || days >= 0)) return false;
      if (mode === 'completed' && r.status !== 'completed') return false;

      // Category & Month filters
      if (selectedCategory !== 'all' && r.category !== selectedCategory) return false;
      if (selectedMonth && !r.dueDate.startsWith(selectedMonth)) return false;

      // Search filter (title, category, date, description, notes)
      if (effectiveSearch) {
        const haystack = `${r.title} ${r.category} ${r.dueDate} ${r.description} ${r.notes}`.toLowerCase();
        if (!haystack.includes(effectiveSearch)) return false;
      }

      // Smart filter tabs (on 'all' mode)
      if (mode === 'all' && activeFilter !== 'all') {
        const bucket = computeReminderBucket(r, todayIso);
        switch (activeFilter) {
          case 'today':
            return r.status === 'pending' && days === 0;
          case 'tomorrow':
            return r.status === 'pending' && days === 1;
          case 'this_week':
            return r.status === 'pending' && days >= 0 && days <= 7;
          case 'this_month':
            return r.dueDate.slice(0, 7) === todayIso.slice(0, 7);
          case 'next_month':
            return bucket === 'upcoming_next_month';
          case 'high_priority':
            return r.priority === 'high' || r.priority === 'urgent';
          case 'pending':
            return r.status === 'pending';
          case 'overdue':
            return r.status === 'pending' && days < 0;
          case 'completed':
            return r.status === 'completed';
        }
      }

      return true;
    });
  }, [reminders, mode, todayIso, selectedCategory, selectedMonth, effectiveSearch, activeFilter]);

  const groupedUpcoming = useMemo(() => {
    if (mode !== 'upcoming') return null;
    const groups: { key: string; label: string; items: Reminder[] }[] = [
      { key: 'due_today', label: 'Due Today', items: [] },
      { key: 'due_tomorrow', label: 'Due Tomorrow', items: [] },
      { key: 'due_in_3_days', label: 'Due in 2–3 Days', items: [] },
      { key: 'due_in_7_days', label: 'Due in 4–7 Days (7-Day Alert Window)', items: [] },
      { key: 'upcoming_this_month', label: 'Later This Month', items: [] },
      { key: 'upcoming_next_month', label: 'Next Month', items: [] },
      { key: 'later', label: 'Future Schedule', items: [] },
    ];
    const map = new Map(groups.map((g) => [g.key, g]));
    for (const r of filteredReminders) {
      const b = computeReminderBucket(r, todayIso);
      const target = map.get(b) ?? map.get('later')!;
      target.items.push(r);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [mode, filteredReminders, todayIso]);

  const pageMeta = {
    all: {
      title: 'All Reminders',
      subtitle: 'Search, filter, postpone, or update every scheduled reminder across months.',
    },
    upcoming: {
      title: 'Upcoming Reminders',
      subtitle: 'Smart countdown view grouped by urgency and active 7-day notification windows.',
    },
    overdue: {
      title: 'Overdue Reminders',
      subtitle: 'Past-due items requiring immediate action, completion, or rescheduling.',
    },
    completed: {
      title: 'Completed Reminders',
      subtitle: 'Permanent archive of completed tasks and paid commitments (never auto-deleted).',
    },
  }[mode];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {pageMeta.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{pageMeta.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onAddNew}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Reminder
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search by title, category, date (YYYY-MM-DD), or notes..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="md:col-span-3">
            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Categories</option>
              {allCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <input
              type="month"
              aria-label="Filter by month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {mode === 'all' && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setActiveFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeFilter === opt.id
                    ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Results List */}
      {filteredReminders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No reminders match this view.</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {mode === 'overdue'
              ? 'Great work — you have no overdue items.'
              : 'Adjust your filters or add a new reminder to get started.'}
          </p>
          {mode !== 'overdue' && mode !== 'completed' && (
            <button
              type="button"
              onClick={onAddNew}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Reminder
            </button>
          )}
        </div>
      ) : groupedUpcoming ? (
        <div className="space-y-5">
          {groupedUpcoming.map((group) => (
            <section
              key={group.key}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200">{group.label}</h2>
                <span className="text-xs font-mono tabular-nums text-slate-400">{group.items.length}</span>
              </div>
              <div>
                {group.items.map((rem) => (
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
            </section>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Showing {filteredReminders.length} reminder{filteredReminders.length === 1 ? '' : 's'}</span>
            {(selectedCategory !== 'all' || selectedMonth || localSearch || activeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch('');
                  setSelectedCategory('all');
                  setSelectedMonth('');
                  setActiveFilter('all');
                }}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
          <div>
            {filteredReminders.map((rem) => (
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
        </div>
      )}
    </div>
  );
};
