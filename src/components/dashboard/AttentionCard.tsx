import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BellOff,
  CalendarPlus,
  Check,
  CheckCircle2,
} from 'lucide-react';
import { Reminder, UserSettings } from '../../types.ts';
import {
  diffCalendarDays,
  formatCountdownLabel,
  formatCurrency,
} from '../../lib/reminderEngine.ts';
import { StatusChip } from '../ui/StatusChip.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { CardListSkeleton } from '../ui/Skeleton.tsx';

interface AttentionCardProps {
  reminders: Reminder[];
  settings: UserSettings;
  todayIso: string;
  loading?: boolean;
  onSelectReminder: (reminder: Reminder) => void;
  onComplete: (reminder: Reminder) => Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => Promise<void>;
  onViewAll: () => void;
}

export const AttentionCard: React.FC<AttentionCardProps> = ({
  reminders,
  todayIso,
  loading = false,
  onSelectReminder,
  onComplete,
  onPostpone,
  onSnooze,
  onViewAll,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  // Overdue first (most overdue at top), then pending due today / soonest
  const items = useMemo(() => {
    return reminders
      .filter((r) => r.status === 'pending')
      .sort((a, b) => {
        const da = diffCalendarDays(todayIso, a.dueDate);
        const db = diffCalendarDays(todayIso, b.dueDate);
        const aOverdue = da < 0 ? 0 : 1;
        const bOverdue = db < 0 ? 0 : 1;
        if (aOverdue !== bOverdue) return aOverdue - bOverdue;
        if (da !== db) return da - db;
        return a.dueTime.localeCompare(b.dueTime);
      })
      .slice(0, 4);
  }, [reminders, todayIso]);

  const overdueTotal = useMemo(
    () =>
      reminders.filter((r) => r.status === 'pending' && diffCalendarDays(todayIso, r.dueDate) < 0)
        .length,
    [reminders, todayIso]
  );

  const runAction = async (id: string, fn: () => Promise<void>) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="Pending and needs attention"
      className="surface-card p-5 sm:p-6 flex flex-col"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)] leading-tight">
            Needs attention
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {overdueTotal > 0
              ? `${overdueTotal} overdue · prioritized first`
              : 'Pending items requiring action'}
          </p>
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
      ) : items.length === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <EmptyState
            compact
            icon={<CheckCircle2 className="w-5 h-5 text-[var(--accent-emerald)]" strokeWidth={1.75} />}
            title="All caught up"
            description="No overdue or pending items need immediate attention right now."
          />
        </div>
      ) : (
        <div className="space-y-3 flex-1">
          {items.map((rem) => {
            const diff = diffCalendarDays(todayIso, rem.dueDate);
            const isOverdue = diff < 0;
            const isBusy = busyId === rem.id;

            return (
              <div
                key={rem.id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-3 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectReminder(rem)}
                    className="min-w-0 text-left flex-1 cursor-pointer group"
                  >
                    <div className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors truncate">
                      {rem.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5">
                      <span>{rem.category}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isOverdue
                            ? 'font-semibold text-[var(--accent-rose-text)]'
                            : 'text-[var(--text-secondary)]'
                        }
                      >
                        {formatCountdownLabel(rem.dueDate, rem.status, todayIso)}
                      </span>
                      {rem.isPayment && rem.amount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                            {formatCurrency(rem.amount, rem.currency)}
                          </span>
                        </>
                      )}
                    </div>
                  </button>

                  <StatusChip variant={isOverdue ? 'overdue' : 'pending'} size="xs" />
                </div>

                {/* Quick Actions: Complete, Postpone +1 day, Snooze */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runAction(rem.id, () => onComplete(rem))}
                    className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-emerald-soft)] hover:bg-[var(--accent-emerald)] text-[var(--accent-emerald-text)] hover:text-white px-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Complete</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runAction(rem.id, () => onPostpone(rem, 1))}
                    title="Postpone by 1 day"
                    className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                    <span>+1d</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runAction(rem.id, () => onSnooze(rem, 4))}
                    title="Snooze for 4 hours"
                    className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <BellOff className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                    <span>Snooze</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {overdueTotal > 0 && (
        <div className="mt-3 pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2 text-xs text-[var(--accent-rose-text)] font-medium">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span>Completing or postponing updates Google Calendar automatically.</span>
        </div>
      )}
    </section>
  );
};
