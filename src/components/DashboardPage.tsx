import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Plus,
} from 'lucide-react';
import { NavPage, NotificationLog, Reminder, UserSettings } from '../types.ts';
import {
  diffCalendarDays,
  formatCountdownLabel,
  formatCurrency,
  formatDisplayDate,
} from '../lib/reminderEngine.ts';
import { formatMonthLabel, getMonthGridMeta } from '../lib/dateUtils.ts';
import { ReminderRow } from './ReminderRow.tsx';

interface DashboardPageProps {
  reminders: Reminder[];
  notificationLogs: NotificationLog[];
  settings: UserSettings;
  todayIso: string;
  onNavigate: (page: NavPage, context?: { prefillDate?: string; isPayment?: boolean }) => void;
  onComplete: (reminder: Reminder) => void | Promise<void>;
  onReopen: (reminder: Reminder) => void | Promise<void>;
  onEdit: (reminder: Reminder) => void;
  onDelete: (reminder: Reminder) => void | Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => void | Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => void | Promise<void>;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  reminders,
  notificationLogs,
  settings,
  todayIso,
  onNavigate,
  onComplete,
  onReopen,
  onEdit,
  onDelete,
  onPostpone,
  onSnooze,
}) => {
  const [miniCal, setMiniCal] = useState(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  const stats = useMemo(() => {
    let todayCount = 0;
    let dueThisWeekCount = 0;
    let upcomingPaymentsCount = 0;
    let overdueCount = 0;
    let completedCount = 0;
    let totalPendingPaymentAmount = 0;

    for (const r of reminders) {
      if (r.status === 'completed') {
        completedCount++;
        continue;
      }
      if (r.status !== 'pending') continue;

      const diff = diffCalendarDays(todayIso, r.dueDate);
      if (diff === 0) todayCount++;
      if (diff >= 0 && diff <= 7) dueThisWeekCount++;
      if (diff < 0) overdueCount++;
      if (r.isPayment) {
        if (diff >= 0) upcomingPaymentsCount++;
        totalPendingPaymentAmount += r.amount;
      }
    }

    return {
      total: reminders.length,
      todayCount,
      dueThisWeekCount,
      upcomingPaymentsCount,
      overdueCount,
      completedCount,
      totalPendingPaymentAmount,
    };
  }, [reminders, todayIso]);

  const todaysActivities = useMemo(
    () => reminders.filter((r) => r.status === 'pending' && r.dueDate === todayIso),
    [reminders, todayIso]
  );

  const nextSevenDays = useMemo(
    () =>
      reminders
        .filter((r) => {
          if (r.status !== 'pending') return false;
          const d = diffCalendarDays(todayIso, r.dueDate);
          return d >= 0 && d <= 7;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [reminders, todayIso]
  );

  const upcomingPayments = useMemo(
    () =>
      reminders
        .filter((r) => r.status === 'pending' && r.isPayment)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 6),
    [reminders]
  );

  const recentNotifications = useMemo(() => notificationLogs.slice(0, 5), [notificationLogs]);

  // Mini Calendar grid via date-fns helpers
  const miniCalYear = miniCal.year;
  const miniCalMonth = miniCal.month;
  const { firstWeekday: firstDayOfWeek, daysInMonth } = getMonthGridMeta(miniCalYear, miniCalMonth);
  const monthLabel = formatMonthLabel(miniCalYear, miniCalMonth, 'MMMM yyyy');

  const shiftMiniCalMonth = (delta: number) => {
    setMiniCal((prev) => {
      const totalMonths = prev.year * 12 + prev.month + delta;
      return { year: Math.floor(totalMonths / 12), month: ((totalMonths % 12) + 12) % 12 };
    });
  };

  const reminderDatesByStatus = useMemo(() => {
    const map = new Map<string, 'overdue' | 'soon' | 'upcoming' | 'completed'>();
    for (const r of reminders) {
      const existing = map.get(r.dueDate);
      let next: 'overdue' | 'soon' | 'upcoming' | 'completed' = 'upcoming';
      if (r.status === 'completed') {
        next = 'completed';
      } else {
        const d = diffCalendarDays(todayIso, r.dueDate);
        if (d < 0) next = 'overdue';
        else if (d <= 3) next = 'soon';
        else next = 'upcoming';
      }
      const rank = { overdue: 4, soon: 3, upcoming: 2, completed: 1 };
      if (!existing || rank[next] > rank[existing]) {
        map.set(r.dueDate, next);
      }
    }
    return map;
  }, [reminders, todayIso]);

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {formatDisplayDate(todayIso, settings.dateFormat)} · {settings.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('add-reminder', { isPayment: false })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Reminder
          </button>
          <button
            type="button"
            onClick={() => onNavigate('add-reminder', { isPayment: true })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Add Payment
          </button>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CalendarIcon className="w-3.5 h-3.5" />
            View Calendar
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            View Reports
          </button>
        </div>
      </div>

      {/* Dynamic Summary Metrics Grid (All 7 requested KPIs) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('all-reminders')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Reminders</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {stats.total}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('upcoming')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Today</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {stats.todayCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('upcoming')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Due This Week</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {stats.dueThisWeekCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('payments')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Upcoming Payments</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {stats.upcomingPaymentsCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('overdue')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-rose-300 dark:hover:border-rose-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Overdue</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {stats.overdueCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('completed')}
          className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Completed</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.completedCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('payments')}
          className="col-span-2 sm:col-span-4 xl:col-span-1 text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Payments</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50 truncate">
            {formatCurrency(stats.totalPendingPaymentAmount, settings.currency)}
          </div>
        </button>
      </div>

      {/* Main 12-Column Split: Left Main Workspace + Right Upcoming / Calendar Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-6">
          {/* A. Today's Activities */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Today&apos;s Activities
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {todaysActivities.length} scheduled
              </span>
            </div>
            {todaysActivities.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No pending reminders scheduled for today.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('add-reminder', { prefillDate: todayIso })}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Schedule something for today
                </button>
              </div>
            ) : (
              <div>
                {todaysActivities.map((rem) => (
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

          {/* B. Next Seven Days */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Next Seven Days
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Active inside the 7-day automatic daily notification window
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('upcoming')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                All upcoming
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {nextSevenDays.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                Your next 7 days are clear. Add upcoming bills or renewals to activate daily countdown alerts.
              </div>
            ) : (
              <div>
                {nextSevenDays.map((rem) => (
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

          {/* C. Upcoming Payments */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Upcoming Payments
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('payments')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                Manage payments
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {upcomingPayments.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No pending payments recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Payment</th>
                      <th className="py-2.5 px-4 font-medium">Category</th>
                      <th className="py-2.5 px-4 font-medium">Due Date</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {upcomingPayments.map((pay) => {
                      const overdue = diffCalendarDays(todayIso, pay.dueDate) < 0;
                      return (
                        <tr
                          key={pay.id}
                          onClick={() => onEdit(pay)}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                            <div>{pay.title}</div>
                            <div
                              className={`text-xs ${
                                overdue
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatCountdownLabel(pay.dueDate, pay.status, todayIso)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                            {pay.category}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {formatDisplayDate(pay.dueDate, settings.dateFormat)}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(pay.amount, pay.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right Column: D. Monthly Calendar + E. Notification History */}
        <div className="xl:col-span-4 space-y-6">
          {/* D. Monthly Mini Calendar */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{monthLabel}</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => shiftMiniCalMonth(-1)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftMiniCalMonth(1)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-400 mb-1.5">
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                <div key={i} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {Array.from({ length: firstDayOfWeek }).map((_, idx) => (
                <div key={`empty-${idx}`} className="h-8" />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1;
                const iso = `${miniCalYear}-${String(miniCalMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const isToday = iso === todayIso;
                const status = reminderDatesByStatus.get(iso);

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => onNavigate('calendar', { prefillDate: iso })}
                    className={`h-8 rounded-lg flex flex-col items-center justify-center relative font-mono tabular-nums transition-colors cursor-pointer ${
                      isToday
                        ? 'bg-blue-600 text-white font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{day}</span>
                    {status && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                          isToday
                            ? 'bg-white'
                            : status === 'overdue'
                              ? 'bg-rose-500'
                              : status === 'soon'
                                ? 'bg-amber-500'
                                : status === 'completed'
                                  ? 'bg-emerald-500'
                                  : 'bg-blue-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Blue: Upcoming · Amber: Soon · Red: Overdue</span>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer shrink-0 ml-2"
              >
                Full view
              </button>
            </div>
          </section>

          {/* E. Recent Notification History */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Notifications
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                View all
              </button>
            </div>

            {recentNotifications.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                No notifications logged yet. Reminders within 7 days of their due date automatically generate daily
                alerts here.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {recentNotifications.map((log) => (
                  <div key={log.id} className="p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {log.reminderTitle}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                        {formatDisplayDate(log.notificationDate, settings.dateFormat)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{log.message}</p>
                    <div className="text-[11px] text-slate-400 capitalize">
                      {log.channel.replace('_', ' ')} · {log.status}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
