import React, { useMemo } from 'react';
import { ArrowUpRight, Calendar, Clock, CreditCard } from 'lucide-react';
import { Reminder, UserSettings } from '../../types.ts';
import {
  diffCalendarDays,
  formatCurrency,
  formatDisplayDate,
} from '../../lib/reminderEngine.ts';
import { EmptyState } from '../ui/EmptyState.tsx';
import { CardListSkeleton } from '../ui/Skeleton.tsx';

interface UpcomingCardProps {
  reminders: Reminder[];
  settings: UserSettings;
  todayIso: string;
  loading?: boolean;
  onSelectReminder: (reminder: Reminder) => void;
  onViewAll: () => void;
  onAddNew: () => void;
}

function formatShortCountdown(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days} days`;
}

export const UpcomingCard: React.FC<UpcomingCardProps> = ({
  reminders,
  settings,
  todayIso,
  loading = false,
  onSelectReminder,
  onViewAll,
  onAddNew,
}) => {
  const upcomingItems = useMemo(() => {
    return reminders
      .filter((r) => {
        if (r.status !== 'pending') return false;
        const d = diffCalendarDays(todayIso, r.dueDate);
        return d >= 0 && d <= 7;
      })
      .sort((a, b) => {
        const cmp = a.dueDate.localeCompare(b.dueDate);
        return cmp !== 0 ? cmp : a.dueTime.localeCompare(b.dueTime);
      })
      .slice(0, 5);
  }, [reminders, todayIso]);

  return (
    <section aria-label="Upcoming reminders" className="surface-card p-5 sm:p-6 flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)] leading-tight">
            Upcoming
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">Next 7 days</p>
        </div>
        <button
          type="button"
          onClick={onViewAll}
          className="min-h-[38px] inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>View all</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
        </button>
      </div>

      {loading ? (
        <CardListSkeleton rows={3} />
      ) : upcomingItems.length === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <EmptyState
            compact
            icon={<Calendar className="w-5 h-5" strokeWidth={1.75} />}
            title="Next 7 days are clear"
            description="Upcoming bills, renewals, and scheduled reminders within 7 days appear here."
            actionLabel="Add Reminder"
            onAction={onAddNew}
          />
        </div>
      ) : (
        <div className="space-y-3 flex-1">
          {upcomingItems.map((rem, idx) => {
            const days = diffCalendarDays(todayIso, rem.dueDate);
            const isSpotlight = idx === 0 && days <= 3;

            return (
              <button
                key={rem.id}
                type="button"
                onClick={() => onSelectReminder(rem)}
                className={`w-full text-left rounded-2xl p-4 transition-all hover-lift cursor-pointer border ${
                  isSpotlight
                    ? 'bg-[var(--accent-amber)] border-transparent text-[#121826]'
                    : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-primary)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{rem.title}</div>
                    <div
                      className={`text-xs mt-0.5 truncate ${
                        isSpotlight ? 'text-[#121826]/80' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {rem.category}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold font-mono tabular-nums whitespace-nowrap ${
                      isSpotlight
                        ? 'bg-white/90 text-[#121826]'
                        : days <= 2
                          ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber-text)]'
                          : 'bg-[var(--accent-sky-soft)] text-[var(--accent-sky-text)]'
                    }`}
                  >
                    {formatShortCountdown(days)}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${
                      isSpotlight
                        ? 'bg-black/10 text-[#121826]'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{rem.dueTime}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${
                      isSpotlight
                        ? 'bg-black/10 text-[#121826]'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{formatDisplayDate(rem.dueDate, settings.dateFormat)}</span>
                  </span>
                  {rem.isPayment && rem.amount > 0 && (
                    <span
                      className={`ml-auto inline-flex items-center gap-1 font-semibold ${
                        isSpotlight ? 'text-[#121826]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                      <span>{formatCurrency(rem.amount, rem.currency)}</span>
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
