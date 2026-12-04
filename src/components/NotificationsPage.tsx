import React, { useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarCheck2,
  Check,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { NotificationLog, UserSettings } from '../types.ts';
import { CalendarSyncState } from '../lib/googleCalendar.ts';
import { formatCurrency, formatDisplayDate } from '../lib/reminderEngine.ts';

interface NotificationsPageProps {
  logs: NotificationLog[];
  settings: UserSettings;
  calendarState: CalendarSyncState;
  onRunEngineNow: () => Promise<void>;
  onConnectCalendar: () => Promise<string>;
  onSyncAllCalendar: () => Promise<string>;
  onMarkRead: (logId: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onSnoozeLog: (logId: string, hours: number) => Promise<void>;
  onRetryLog: (log: NotificationLog) => Promise<void>;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  logs,
  settings,
  calendarState,
  onRunEngineNow,
  onConnectCalendar,
  onSyncAllCalendar,
  onMarkRead,
  onMarkAllRead,
  onSnoozeLog,
  onRetryLog,
}) => {
  const [browserPerm, setBrowserPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filterChannel, setFilterChannel] = useState<'all' | 'in_app' | 'browser'>('all');

  const requestBrowserPermission = async () => {
    if (busyAction) return;
    if (typeof Notification === 'undefined') {
      setStatusFeedback('Browser notifications are not supported in this browser. Google Calendar alerts still work.');
      return;
    }
    if (Notification.permission === 'denied') {
      setBrowserPerm('denied');
      setStatusFeedback(
        'Notifications are blocked for this site. Open your browser address-bar site settings → Notifications → Allow, then reload.'
      );
      return;
    }
    setBusyAction('browser');
    try {
      const result = await Notification.requestPermission();
      setBrowserPerm(result);
      if (result === 'granted') {
        const title = 'MyReminder Notifications Active';
        const options: NotificationOptions = {
          body: 'You will receive 7-day countdown reminders directly on this device.',
          icon: '/pwa-192x192.png',
        };
        try {
          new Notification(title, options);
        } catch {
          if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            await reg.showNotification(title, options);
          }
        }
        setStatusFeedback('Browser notifications granted and verified with a test alert.');
      } else if (result === 'denied') {
        setStatusFeedback(
          'Notification permission was blocked. To re-enable later, open browser Site Settings → Notifications → Allow.'
        );
      } else {
        setStatusFeedback('Notification permission prompt was dismissed.');
      }
    } catch (err) {
      setStatusFeedback(
        err instanceof Error ? err.message : 'Unable to request browser notification permission.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunEngine = async () => {
    if (busyAction) return;
    setBusyAction('engine');
    setStatusFeedback(null);
    try {
      await onRunEngineNow();
      setStatusFeedback('7-day reminder engine check completed. Duplicate daily logs are automatically skipped.');
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Failed to run 7-day reminder check.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCalendarAction = async () => {
    if (busyAction) return;
    setBusyAction('calendar');
    setStatusFeedback(null);
    try {
      const msg =
        calendarState.status === 'connected' ? await onSyncAllCalendar() : await onConnectCalendar();
      setStatusFeedback(msg);
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Google Calendar action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const runLogAction = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Unable to update notification log.');
    } finally {
      setBusyAction(null);
    }
  };

  const visibleLogs = filterChannel === 'all' ? logs : logs.filter((l) => l.channel === filterChannel);
  const unreadCount = logs.filter((l) => !l.read).length;

  const calendarStatusLabel =
    calendarState.status === 'connected'
      ? 'Connected'
      : calendarState.status === 'connecting'
        ? 'Connecting...'
        : calendarState.status === 'needs_reconnect'
          ? 'Needs reconnect'
          : calendarState.status === 'error'
            ? 'Error'
            : 'Not connected';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Notifications &amp; Delivery Center
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Manage Google Calendar native alerts, Browser notifications, and In-App 7-day countdown reminders.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runLogAction('mark_all', onMarkAllRead)}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              Mark All Read ({unreadCount})
            </button>
          )}
          <button
            type="button"
            onClick={handleRunEngine}
            disabled={busyAction === 'engine'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'engine' ? 'animate-spin' : ''}`} />
            Run 7-Day Check Now
          </button>
        </div>
      </div>

      {statusFeedback && (
        <div
          role="status"
          className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-4 py-3 text-xs text-blue-900 dark:text-blue-200"
        >
          {statusFeedback}
        </div>
      )}

      {/* Three Delivery Channels Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Channel A: Google Calendar Native Reminders */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <CalendarCheck2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Google Calendar Alerts</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Status:{' '}
              <strong className="text-slate-800 dark:text-slate-200">{calendarStatusLabel}</strong> · Reminders:{' '}
              <strong>{settings.googleCalendarRemindersEnabled !== false ? '7, 5, 3, 1d + due time' : 'At due time'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handleCalendarAction}
            disabled={busyAction === 'calendar'}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {busyAction === 'calendar'
              ? 'Working...'
              : calendarState.status === 'connected'
                ? 'Sync All Reminders Now'
                : calendarState.status === 'needs_reconnect'
                  ? 'Reconnect Google Calendar'
                  : 'Connect Google Calendar'}
          </button>
        </div>

        {/* Channel B: Browser Notifications */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Browser Notifications</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Permission: <strong className="capitalize text-slate-800 dark:text-slate-200">{browserPerm}</strong>
            </p>
            {browserPerm === 'denied' && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                Blocked in browser settings. Tap the lock icon in your address bar → Notifications → Allow.
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busyAction === 'browser'}
            onClick={() => void requestBrowserPermission()}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {browserPerm === 'granted'
              ? 'Send Browser Test Alert'
              : browserPerm === 'denied'
                ? 'How to Re-enable Alerts'
                : 'Enable Browser Alerts'}
          </button>
        </div>

        {/* Channel C: In-App & Schedule */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <BellRing className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>In-App &amp; Daily Schedule</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Daily trigger: <strong className="font-mono">{settings.defaultReminderTime}</strong> ({settings.timezone})
            </p>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            7-Day Countdown: {settings.sevenDayReminderEnabled ? 'Enabled' : 'Paused'} · Overdue:{' '}
            {settings.overdueAlertsEnabled ? 'Enabled' : 'Paused'}
          </div>
        </div>
      </div>

      {/* Delivery Note */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        <strong className="text-slate-900 dark:text-slate-100">How background alerts work:</strong> Every
        synced reminder is created on your Google Calendar with native popup reminders (7, 5, 3, and 1 day before,
        plus at the due time), so Google Calendar delivers notifications reliably across Android, iPhone, and
        desktop even when MyReminder is closed. In-App and Browser alerts run whenever you open MyReminder.
      </div>

      {/* Notification Delivery History */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Notification History ({visibleLogs.length})
          </h2>
          <div className="flex items-center gap-1">
            {(['all', 'in_app', 'browser'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setFilterChannel(ch)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize cursor-pointer ${
                  filterChannel === ch
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {ch.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        {visibleLogs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No notification logs recorded yet. Add a reminder due within 7 days and click &ldquo;Run 7-Day Check
            Now&rdquo; to see deduplicated daily alerts.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleLogs.map((log) => (
              <div
                key={log.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  !log.read ? 'bg-blue-50/35 dark:bg-blue-950/20' : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.reminderTitle}
                    </span>
                    {log.amount > 0 && (
                      <span className="font-mono tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300">
                        {formatCurrency(log.amount, log.currency)}
                      </span>
                    )}
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Sent {formatDisplayDate(log.notificationDate, settings.dateFormat)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{log.message}</p>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                    <span className="capitalize">Channel: {log.channel.replace('_', ' ')}</span>
                    <span>·</span>
                    <span
                      className={
                        log.status === 'failed'
                          ? 'text-rose-600 dark:text-rose-400 font-medium capitalize'
                          : 'text-emerald-600 dark:text-emerald-400 capitalize'
                      }
                    >
                      Status: {log.status}
                    </span>
                    <span>·</span>
                    <span>Type: {log.notificationType.replace('_', ' ')}</span>
                    {log.retryCount > 0 && <span>· Retries: {log.retryCount}</span>}
                    {log.errorDetail && <span className="text-amber-600 dark:text-amber-400">· {log.errorDetail}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!log.read && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runLogAction(`read_${log.id}`, () => onMarkRead(log.id))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Read
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runLogAction(`snooze_${log.id}`, () => onSnoozeLog(log.id, 24))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Snooze 1d
                  </button>
                  {log.status !== 'sent' && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runLogAction(`retry_${log.id}`, () => onRetryLog(log))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
