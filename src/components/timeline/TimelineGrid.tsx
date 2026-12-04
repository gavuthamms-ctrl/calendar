import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Calendar as CalendarIcon,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Filter,
  Plus,
  Receipt,
  Repeat,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CustomCategory, Reminder, UserSettings } from '../../types.ts';
import {
  formatMonthLabel,
  getMonthGridMeta,
  isValidIsoDate,
} from '../../lib/dateUtils.ts';
import {
  addCalendarDays,
  formatCurrency,
  formatDisplayDate,
} from '../../lib/reminderEngine.ts';
import {
  formatTimelineAnchorDate,
  getTimelineEventStatus,
  getTimelineWindow,
  getWeekWindow,
  groupRemindersIntoTimelineRows,
  packRowEvents,
  TimelineRowIconKey,
  TimelineViewMode,
} from '../../lib/timelineUtils.ts';
import { EventBar } from './EventBar.tsx';
import { StatusChip } from '../ui/StatusChip.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { TimelineSkeleton } from '../ui/Skeleton.tsx';

interface TimelineGridProps {
  reminders: Reminder[];
  customCategories: CustomCategory[];
  settings: UserSettings;
  todayIso: string;
  loading?: boolean;
  initialView?: TimelineViewMode;
  initialAnchorDate?: string;
  title?: string;
  onSelectReminder: (reminder: Reminder) => void;
  onRescheduleReminder: (reminder: Reminder, targetIsoDate: string) => void | Promise<void>;
  onAddOnDate: (isoDate: string) => void;
  onViewAll: () => void;
}

const ROW_ICON_MAP: Record<
  TimelineRowIconKey,
  React.ComponentType<{ className?: string; strokeWidth?: number }>
> = {
  bills: Receipt,
  emis: CreditCard,
  insurance: ShieldCheck,
  subscriptions: Repeat,
  tasks: CheckSquare,
};

const ROW_AVATAR_TONE: Record<string, string> = {
  emerald: 'bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald-text)]',
  indigo: 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]',
  amber: 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber-text)]',
  sky: 'bg-[var(--accent-sky-soft)] text-[var(--accent-sky-text)]',
  rose: 'bg-[var(--accent-rose-soft)] text-[var(--accent-rose-text)]',
};

const COL_WIDTH_PX = 76;
const LANE_HEIGHT_PX = 54;
const ROW_PADDING_Y_PX = 10;

export const TimelineGrid: React.FC<TimelineGridProps> = ({
  reminders,
  customCategories,
  settings,
  todayIso,
  loading = false,
  initialView = 'timeline',
  initialAnchorDate,
  title = 'Planned Timeline',
  onSelectReminder,
  onRescheduleReminder,
  onAddOnDate,
  onViewAll,
}) => {
  const [viewMode, setViewMode] = useState<TimelineViewMode>(initialView);
  const [anchorIso, setAnchorIso] = useState<string>(
    initialAnchorDate && isValidIsoDate(initialAnchorDate) ? initialAnchorDate : todayIso
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed' | 'overdue'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'payment' | 'activity'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Drag & drop reschedule state
  const draggingReminderRef = useRef<Reminder | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);

  const allCategories = useMemo(
    () => Array.from(new Set(reminders.map((r) => r.category))).sort(),
    [reminders]
  );

  const filteredReminders = useMemo(() => {
    return reminders.filter((r) => {
      if (r.status === 'cancelled') return false;
      if (typeFilter === 'payment' && !r.isPayment) return false;
      if (typeFilter === 'activity' && r.isPayment) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (statusFilter !== 'all') {
        const st = getTimelineEventStatus(r, todayIso);
        if (statusFilter === 'completed' && st !== 'done') return false;
        if (statusFilter === 'overdue' && st !== 'overdue') return false;
        if (statusFilter === 'pending' && st === 'done') return false;
      }
      return true;
    });
  }, [reminders, typeFilter, categoryFilter, statusFilter, todayIso]);

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0);

  const timelineDays = useMemo(
    () => getTimelineWindow(anchorIso, todayIso, 17, 4),
    [anchorIso, todayIso]
  );
  const weekDays = useMemo(() => getWeekWindow(anchorIso, todayIso), [anchorIso, todayIso]);

  const rows = useMemo(
    () => groupRemindersIntoTimelineRows(filteredReminders, customCategories),
    [filteredReminders, customCategories]
  );

  const todayColIndex = useMemo(
    () => timelineDays.findIndex((d) => d.isToday),
    [timelineDays]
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

  const monthYear = Number(anchorIso.slice(0, 4));
  const monthIdx0 = Number(anchorIso.slice(5, 7)) - 1;
  const { firstWeekday, daysInMonth } = getMonthGridMeta(monthYear, monthIdx0);

  const shiftAnchor = (direction: -1 | 1) => {
    if (viewMode === 'day') {
      setAnchorIso((prev) => addCalendarDays(prev, direction));
    } else if (viewMode === 'week') {
      setAnchorIso((prev) => addCalendarDays(prev, direction * 7));
    } else if (viewMode === 'month') {
      const totalMonths = monthYear * 12 + monthIdx0 + direction;
      const ny = Math.floor(totalMonths / 12);
      const nm = ((totalMonths % 12) + 12) % 12;
      setAnchorIso(`${ny}-${String(nm + 1).padStart(2, '0')}-01`);
    } else {
      setAnchorIso((prev) => addCalendarDays(prev, direction * 7));
    }
  };

  const handleDragStart = (e: React.DragEvent<HTMLButtonElement>, reminder: Reminder) => {
    draggingReminderRef.current = reminder;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', reminder.id);
  };

  const handleDropOnDate = (e: React.DragEvent, targetIso: string) => {
    e.preventDefault();
    setDragOverDate(null);
    const draggedId = e.dataTransfer.getData('text/plain');
    const dragged =
      draggingReminderRef.current ??
      reminders.find((r) => r.id === draggedId) ??
      null;
    draggingReminderRef.current = null;

    if (!dragged || dragged.dueDate === targetIso) return;
    void onRescheduleReminder(dragged, targetIso);
  };

  if (loading) {
    return <TimelineSkeleton />;
  }

  return (
    <section
      aria-label={title}
      className="surface-card overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="px-5 sm:px-6 pt-5 pb-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight">
              {title}
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 hidden sm:block">
              Drag any bar onto a day to reschedule and sync with Google Calendar, or click to inspect.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Date Picker Pill with Prev / Next / Today */}
          <div className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-1">
            <button
              type="button"
              onClick={() => shiftAnchor(-1)}
              aria-label="Previous range"
              className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>

            <label className="relative inline-flex items-center gap-1.5 px-2.5 text-xs sm:text-sm font-medium text-[var(--text-primary)] cursor-pointer select-none whitespace-nowrap">
              <CalendarIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
              <span className="tabular-nums">
                {viewMode === 'month'
                  ? formatMonthLabel(monthYear, monthIdx0, 'MMMM yyyy')
                  : formatTimelineAnchorDate(anchorIso)}
              </span>
              <input
                type="date"
                aria-label="Jump to date"
                value={anchorIso}
                onChange={(e) => {
                  if (isValidIsoDate(e.target.value)) setAnchorIso(e.target.value);
                }}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </label>

            <button
              type="button"
              onClick={() => shiftAnchor(1)}
              aria-label="Next range"
              className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          {anchorIso !== todayIso && (
            <button
              type="button"
              onClick={() => setAnchorIso(todayIso)}
              className="min-h-[40px] rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors cursor-pointer whitespace-nowrap"
            >
              Today
            </button>
          )}

          {/* Filter Popover Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              aria-expanded={filterOpen}
              className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeFilterCount > 0
                  ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-semibold'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              <Filter className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>

            {filterOpen && (
              <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] p-4 z-40 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Filter timeline
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilterOpen(false)}
                    aria-label="Close filters"
                    className="p-1 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Status
                  </label>
                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as 'all' | 'pending' | 'completed' | 'overdue')
                    }
                    className="w-full min-h-[40px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-xs text-[var(--text-primary)]"
                  >
                    <option value="all">All statuses</option>
                    <option value="pending">Pending &amp; Upcoming</option>
                    <option value="overdue">Overdue only</option>
                    <option value="completed">Done only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Type
                  </label>
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'all' | 'payment' | 'activity')}
                    className="w-full min-h-[40px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-xs text-[var(--text-primary)]"
                  >
                    <option value="all">Payments &amp; Tasks</option>
                    <option value="payment">Payments &amp; Bills only</option>
                    <option value="activity">Activities &amp; Tasks only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Category
                  </label>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-xs text-[var(--text-primary)]"
                  >
                    <option value="all">All categories</option>
                    {allCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setTypeFilter('all');
                      setCategoryFilter('all');
                    }}
                    className="w-full min-h-[38px] rounded-xl bg-[var(--bg-surface-hover)] text-xs font-semibold text-[var(--text-primary)] hover:opacity-90 cursor-pointer"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* View All Link */}
          <button
            type="button"
            onClick={onViewAll}
            className="min-h-[40px] inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>View all</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
          </button>

          {/* Segmented View Switcher: Day | Week | Month | Timeline */}
          <div
            role="tablist"
            aria-label="Calendar view mode"
            className="inline-flex items-center p-1 rounded-full bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]"
          >
            {(
              [
                { id: 'day', label: 'Day' },
                { id: 'week', label: 'Week' },
                { id: 'month', label: 'Month' },
                { id: 'timeline', label: 'Timeline' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(tab.id)}
                  className={`min-h-[34px] px-3 rounded-full text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ===================================================================
          VIEW 1: PLANNED TIMELINE (Horizontal scroll with sticky first col & sticky date header)
         =================================================================== */}
      {viewMode === 'timeline' && (
        <>
          {/* Mobile Agenda List (< 768px) for zero cramped horizontal pinching on small screens */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {filteredReminders.filter((r) =>
              timelineDays.some((d) => d.iso === r.dueDate)
            ).length === 0 ? (
              <EmptyState
                compact
                icon={<CalendarIcon className="w-5 h-5" strokeWidth={1.75} />}
                title="No events in this 17-day window"
                description="Add a bill, EMI, or reminder or shift the timeline date range."
                actionLabel="Add Reminder"
                onAction={() => onAddOnDate(anchorIso)}
              />
            ) : (
              timelineDays
                .filter((d) => (remindersByDate.get(d.iso)?.length ?? 0) > 0)
                .map((d) => {
                  const dayItems = remindersByDate.get(d.iso) ?? [];
                  return (
                    <div key={d.iso} className="p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-semibold font-mono tabular-nums px-2.5 py-1 rounded-full ${
                              d.isToday
                                ? 'bg-[var(--accent-primary)] text-white'
                                : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]'
                            }`}
                          >
                            {d.weekdayShort} {d.dayNumber} {d.monthShort}
                          </span>
                          {d.isToday && (
                            <span className="text-xs font-semibold text-[var(--accent-primary)]">
                              Today
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onAddOnDate(d.iso)}
                          aria-label={`Add reminder on ${d.iso}`}
                          className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                        >
                          <Plus className="w-4 h-4" strokeWidth={1.75} />
                        </button>
                      </div>
                      <div className="space-y-2">
                        {dayItems.map((rem) => (
                          <EventBar
                            key={rem.id}
                            reminder={rem}
                            status={getTimelineEventStatus(rem, todayIso)}
                            onClick={onSelectReminder}
                            className="w-full"
                          />
                        ))}
                      </div>
                    </div>
                  );
                })
            )}
          </div>

          {/* Desktop & Tablet Sticky Horizontal Timeline Grid */}
          <div className="hidden md:block overflow-x-auto relative">
            <div
              className="relative"
              style={{
                minWidth: `${232 + timelineDays.length * COL_WIDTH_PX}px`,
              }}
            >
              {/* Sticky Date Header Row */}
              <div className="sticky top-0 z-20 flex bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
                <div className="sticky left-0 z-30 w-[232px] shrink-0 px-5 py-3.5 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Categories
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                    {filteredReminders.length} total
                  </span>
                </div>

                <div className="flex flex-1">
                  {timelineDays.map((col) => (
                    <div
                      key={col.iso}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverDate !== col.iso) setDragOverDate(col.iso);
                      }}
                      onDragLeave={() => {
                        if (dragOverDate === col.iso) setDragOverDate(null);
                      }}
                      onDrop={(e) => handleDropOnDate(e, col.iso)}
                      style={{ width: `${COL_WIDTH_PX}px` }}
                      className={`shrink-0 py-2.5 flex flex-col items-center justify-center relative border-r border-[var(--border-subtle)]/70 transition-colors ${
                        dragOverDate === col.iso ? 'bg-[var(--accent-primary-soft)]' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onAddOnDate(col.iso)}
                        title={`Add reminder on ${formatDisplayDate(col.iso, settings.dateFormat)}`}
                        className={`flex flex-col items-center justify-center rounded-2xl px-2.5 py-1.5 transition-colors cursor-pointer ${
                          col.isToday
                            ? 'bg-[var(--accent-sky)] text-white shadow-sm'
                            : 'hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className={`text-[11px] font-medium leading-none ${
                            col.isToday ? 'text-white/95' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {col.weekdayShort}
                        </span>
                        <span className="text-sm font-semibold font-mono tabular-nums mt-1 leading-none">
                          {col.dayNumber}
                        </span>
                      </button>
                      {col.isToday && (
                        <span className="mt-1 text-[10px] font-semibold text-[var(--accent-sky-text)] leading-none">
                          Today
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Timeline Body Rows + Dashed Today Guide */}
              <div className="relative">
                {/* Vertical Dashed Today Indicator Line */}
                {todayColIndex >= 0 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 z-10 border-l-2 border-dashed border-[var(--accent-sky)]"
                    style={{
                      left: `${232 + todayColIndex * COL_WIDTH_PX + COL_WIDTH_PX / 2}px`,
                    }}
                  />
                )}

                {rows.map((row) => {
                  const Icon = ROW_ICON_MAP[row.iconKey];
                  const { events, laneCount } = packRowEvents(row.reminders, timelineDays, todayIso, 3);
                  const rowHeight = Math.max(72, laneCount * LANE_HEIGHT_PX + ROW_PADDING_Y_PX * 2);

                  return (
                    <div
                      key={row.id}
                      className="flex border-b border-[var(--border-subtle)] last:border-b-0"
                      style={{ minHeight: `${rowHeight}px` }}
                    >
                      {/* Sticky First Column: Row Label */}
                      <div className="sticky left-0 z-20 w-[232px] shrink-0 px-5 py-3 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex items-center gap-3">
                        <span
                          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                            ROW_AVATAR_TONE[row.accentTone]
                          }`}
                        >
                          <Icon className="w-[18px] h-[18px]" strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {row.label}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] truncate">
                            {row.subtitle}
                          </div>
                        </div>
                      </div>

                      {/* Day Grid Track + Positioned Event Bars */}
                      <div className="relative flex flex-1">
                        {timelineDays.map((col) => (
                          <div
                            key={col.iso}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (dragOverDate !== col.iso) setDragOverDate(col.iso);
                            }}
                            onDragLeave={() => {
                              if (dragOverDate === col.iso) setDragOverDate(null);
                            }}
                            onDrop={(e) => handleDropOnDate(e, col.iso)}
                            onDoubleClick={() => onAddOnDate(col.iso)}
                            style={{ width: `${COL_WIDTH_PX}px` }}
                            className={`shrink-0 border-r border-[var(--border-subtle)]/60 transition-colors ${
                              col.isWeekend ? 'bg-weekend-hatch' : ''
                            } ${
                              dragOverDate === col.iso
                                ? 'bg-[var(--accent-primary-soft)] ring-1 ring-inset ring-[var(--accent-primary)]'
                                : ''
                            }`}
                          />
                        ))}

                        {/* Event Bars Layer */}
                        {events.map((item) => (
                          <div
                            key={item.reminder.id}
                            className="absolute z-10 px-1.5"
                            style={{
                              left: `${item.startIndex * COL_WIDTH_PX}px`,
                              width: `${item.spanCols * COL_WIDTH_PX}px`,
                              top: `${ROW_PADDING_Y_PX + item.laneIndex * LANE_HEIGHT_PX}px`,
                            }}
                          >
                            <EventBar
                              reminder={item.reminder}
                              status={item.status}
                              onClick={onSelectReminder}
                              onDragStart={handleDragStart}
                              onDragEnd={() => setDragOverDate(null)}
                              className="w-full"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}

      {/* ===================================================================
          VIEW 2: WEEK VIEW (Built from the same EventBar & StatusChip components)
         =================================================================== */}
      {viewMode === 'week' && (
        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map((day) => {
            const items = remindersByDate.get(day.iso) ?? [];
            return (
              <div
                key={day.iso}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverDate !== day.iso) setDragOverDate(day.iso);
                }}
                onDragLeave={() => {
                  if (dragOverDate === day.iso) setDragOverDate(null);
                }}
                onDrop={(e) => handleDropOnDate(e, day.iso)}
                className={`rounded-2xl border p-3 min-h-[200px] flex flex-col transition-colors ${
                  day.isWeekend ? 'bg-weekend-hatch' : 'bg-[var(--bg-surface-subtle)]'
                } ${
                  dragOverDate === day.iso
                    ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary-soft)]'
                    : day.isToday
                      ? 'border-[var(--accent-sky)]'
                      : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-subtle)]">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-muted)]">
                      {day.weekdayShort}
                    </div>
                    <div
                      className={`text-lg font-semibold font-mono tabular-nums ${
                        day.isToday ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {day.dayNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddOnDate(day.iso)}
                    aria-label={`Add reminder on ${day.iso}`}
                    className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--accent-primary)] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>

                <div className="mt-2.5 space-y-2 flex-1">
                  {items.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] pt-2">Clear</p>
                  ) : (
                    items.map((rem) => (
                      <EventBar
                        key={rem.id}
                        reminder={rem}
                        status={getTimelineEventStatus(rem, todayIso)}
                        onClick={onSelectReminder}
                        onDragStart={handleDragStart}
                        onDragEnd={() => setDragOverDate(null)}
                        compact
                        className="w-full"
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ===================================================================
          VIEW 3: MONTH VIEW (Shared EventBar & drag-drop rescheduling)
         =================================================================== */}
      {viewMode === 'month' && (
        <div>
          <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-center text-xs font-semibold text-[var(--text-secondary)]">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-2.5">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {Array.from({ length: firstWeekday }).map((_, i) => (
              <div
                key={`blank-${i}`}
                className="min-h-[84px] sm:min-h-[112px] border-r border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50"
              />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const iso = `${monthYear}-${String(monthIdx0 + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayItems = remindersByDate.get(iso) ?? [];
              const isToday = iso === todayIso;
              const isWeekend = (firstWeekday + idx) % 7 === 0 || (firstWeekday + idx) % 7 === 6;

              return (
                <div
                  key={iso}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverDate !== iso) setDragOverDate(iso);
                  }}
                  onDragLeave={() => {
                    if (dragOverDate === iso) setDragOverDate(null);
                  }}
                  onDrop={(e) => handleDropOnDate(e, iso)}
                  className={`min-h-[84px] sm:min-h-[112px] p-1.5 sm:p-2 border-r border-b border-[var(--border-subtle)] flex flex-col transition-colors ${
                    isWeekend ? 'bg-weekend-hatch' : 'bg-[var(--bg-surface)]'
                  } ${
                    dragOverDate === iso
                      ? 'bg-[var(--accent-primary-soft)] ring-1 ring-inset ring-[var(--accent-primary)]'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAnchorIso(iso);
                        setViewMode('day');
                      }}
                      className={`w-7 h-7 rounded-full text-xs font-semibold font-mono tabular-nums flex items-center justify-center cursor-pointer transition-colors ${
                        isToday
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      {day}
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddOnDate(iso)}
                      aria-label={`Add reminder on ${iso}`}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--text-muted)] opacity-0 hover:opacity-100 focus:opacity-100 hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>

                  <div className="space-y-1 overflow-hidden">
                    {dayItems.slice(0, 2).map((rem) => (
                      <EventBar
                        key={rem.id}
                        reminder={rem}
                        status={getTimelineEventStatus(rem, todayIso)}
                        onClick={onSelectReminder}
                        onDragStart={handleDragStart}
                        onDragEnd={() => setDragOverDate(null)}
                        compact
                        className="w-full !rounded-xl !min-h-[30px] !px-2"
                      />
                    ))}
                    {dayItems.length > 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAnchorIso(iso);
                          setViewMode('day');
                        }}
                        className="text-[11px] font-semibold text-[var(--accent-primary)] pl-1 hover:underline cursor-pointer"
                      >
                        +{dayItems.length - 2} more
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================
          VIEW 4: DAY AGENDA VIEW
         =================================================================== */}
      {viewMode === 'day' && (
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                {formatTimelineAnchorDate(anchorIso)}
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {(remindersByDate.get(anchorIso) ?? []).length} scheduled item
                {(remindersByDate.get(anchorIso) ?? []).length === 1 ? '' : 's'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onAddOnDate(anchorIso)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-4 py-2 text-sm font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={1.75} />
              <span>Add on this day</span>
            </button>
          </div>

          {(remindersByDate.get(anchorIso) ?? []).length === 0 ? (
            <EmptyState
              compact
              icon={<CalendarIcon className="w-5 h-5" strokeWidth={1.75} />}
              title="Your day is clear"
              description={`No reminders or bills are scheduled for ${formatDisplayDate(
                anchorIso,
                settings.dateFormat
              )}.`}
              actionLabel="Schedule a reminder"
              onAction={() => onAddOnDate(anchorIso)}
            />
          ) : (
            <div className="space-y-2.5">
              {(remindersByDate.get(anchorIso) ?? []).map((rem) => {
                const st = getTimelineEventStatus(rem, todayIso);
                return (
                  <div
                    key={rem.id}
                    onClick={() => onSelectReminder(rem)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectReminder(rem);
                      }
                    }}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] p-4 flex flex-wrap items-center justify-between gap-3 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5">
                        <span className="text-xs font-mono tabular-nums font-semibold text-[var(--accent-primary)]">
                          {rem.dueTime}
                        </span>
                        <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {rem.title}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-2">
                        <span>{rem.category}</span>
                        {rem.isPayment && rem.amount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                              {formatCurrency(rem.amount, rem.currency)}
                            </span>
                          </>
                        )}
                        {rem.repeatFrequency !== 'none' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">Repeats {rem.repeatFrequency}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <StatusChip variant={st} size="sm" />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
