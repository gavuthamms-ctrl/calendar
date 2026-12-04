import React, { useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  Clock,
  Mail,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { NotificationLog, PushSubscriptionRecord, UserSettings } from '../types.ts';
import { formatCurrency, formatDisplayDate } from '../lib/reminderEngine.ts';

interface ServerChannelCapabilities {
  emailConfigured: boolean;
  pushConfigured: boolean;
  vapidPublicKey: string | null;
  schedulerActive: boolean;
}

interface NotificationsPageProps {
  logs: NotificationLog[];
  pushSubscriptions: PushSubscriptionRecord[];
  settings: UserSettings;
  userEmail: string;
  channelConfig: ServerChannelCapabilities;
  onRunEngineNow: () => Promise<void>;
  onMarkRead: (logId: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onSnoozeLog: (logId: string, hours: number) => Promise<void>;
  onRetryLog: (log: NotificationLog) => Promise<void>;
  onRegisterPush: () => Promise<string>;
  onSendTestEmail: () => Promise<string>;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  logs,
  pushSubscriptions,
  settings,
  userEmail,
  channelConfig,
  onRunEngineNow,
  onMarkRead,
  onMarkAllRead,
  onSnoozeLog,
  onRetryLog,
  onRegisterPush,
  onSendTestEmail,
}) => {
  const [browserPerm, setBrowserPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filterChannel, setFilterChannel] = useState<'all' | NotificationLog['channel']>('all');

  const requestBrowserPermission = async () => {
    if (typeof Notification === 'undefined') {
      setStatusFeedback('Browser notifications are not supported in this environment.');
      return;
    }
    const result = await Notification.requestPermission();
    setBrowserPerm(result);
    if (result === 'granted') {
      new Notification('MyReminder Notifications Active', {
        body: 'You will receive 7-day countdown reminders directly on this device.',
        icon: '/pwa-192x192.png',
      });
      setStatusFeedback('Browser notifications granted and verified with a test alert.');
    } else {
      setStatusFeedback('Notification permission was not granted. You can enable it in browser site settings.');
    }
  };

  const handleRunEngine = async () => {
    setBusyAction('engine');
    setStatusFeedback(null);
    try {
      await onRunEngineNow();
      setStatusFeedback('7-day reminder engine check completed. Duplicate daily logs are automatically skipped.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterPush = async () => {
    setBusyAction('push');
    setStatusFeedback(null);
    try {
      const msg = await onRegisterPush();
      setStatusFeedback(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestEmail = async () => {
    setBusyAction('email');
    setStatusFeedback(null);
    try {
      const msg = await onSendTestEmail();
      setStatusFeedback(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const visibleLogs = filterChannel === 'all' ? logs : logs.filter((l) => l.channel === filterChannel);
  const unreadCount = logs.filter((l) => !l.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Notifications &amp; Delivery Center
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Manage Browser, Mobile PWA Push, Email (SMTP), and In-App 7-day automatic alerts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void onMarkAllRead()}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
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
        <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-4 py-3 text-xs text-blue-900 dark:text-blue-200">
          {statusFeedback}
        </div>
      )}

      {/* Four Channels Configuration Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Channel A: Browser Push */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Browser Notifications</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Permission: <strong className="capitalize text-slate-800 dark:text-slate-200">{browserPerm}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={requestBrowserPermission}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {browserPerm === 'granted' ? 'Send Browser Test Alert' : 'Enable Browser Alerts'}
          </button>
        </div>

        {/* Channel B: Mobile PWA Push */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <Smartphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Mobile PWA Push</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Registered endpoints: <strong className="font-mono">{pushSubscriptions.length}</strong> · Server VAPID:{' '}
              <strong>{channelConfig.pushConfigured ? 'Ready' : 'Needs env keys'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handleRegisterPush}
            disabled={busyAction === 'push'}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {busyAction === 'push' ? 'Registering...' : 'Register This Device'}
          </button>
        </div>

        {/* Channel C: Email Notifications */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
              <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Email Alerts (SMTP)</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {userEmail} · Server SMTP:{' '}
              <strong>{channelConfig.emailConfigured ? 'Configured' : 'Needs SMTP env'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestEmail}
            disabled={busyAction === 'email'}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {busyAction === 'email' ? 'Sending...' : 'Send Test Email'}
          </button>
        </div>

        {/* Channel D: In-App & Schedule */}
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

      {/* Platform Notes (iOS Safari Home Screen & HTTPS requirement) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        <strong className="text-slate-900 dark:text-slate-100">Platform Push Notes:</strong> Background Web Push
        requires HTTPS in production and configured <code className="font-mono">VAPID_PUBLIC_KEY</code> /{' '}
        <code className="font-mono">VAPID_PRIVATE_KEY</code> server variables (see <code className="font-mono">.env.example</code>).
        On <strong>iPhone / iPad (iOS 16.4+)</strong>, Safari requires adding MyReminder to your Home Screen first
        (Share &rarr; Add to Home Screen) and granting notification permission from the installed Home Screen app.
      </div>

      {/* Notification Delivery History */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Notification History ({visibleLogs.length})
          </h2>
          <div className="flex items-center gap-1">
            {(['all', 'in_app', 'browser', 'push', 'email'] as const).map((ch) => (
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
                      onClick={() => void onMarkRead(log.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void onSnoozeLog(log.id, 24)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Snooze 1d
                  </button>
                  {log.status !== 'sent' && (
                    <button
                      type="button"
                      onClick={() => void onRetryLog(log)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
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
