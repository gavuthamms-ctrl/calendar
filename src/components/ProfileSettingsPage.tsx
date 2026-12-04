import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Check,
  CloudDownload,
  Download,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
  Sun,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import {
  CalendarPullChange,
  COMMON_TIMEZONES,
  CURRENCY_OPTIONS,
  CurrencyCode,
  CustomCategory,
  DateFormatOption,
  DeviceRecord,
  PaymentRecord,
  Reminder,
  ThemeMode,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { buildUserBackupJson, RestoreProgress } from '../lib/firestoreService.ts';
import { BulkSyncProgress, CalendarSyncState } from '../lib/googleCalendar.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface ProfileSettingsPageProps {
  mode: 'profile' | 'settings';
  profile: UserProfile | null;
  settings: UserSettings;
  devices: DeviceRecord[];
  customCategories: CustomCategory[];
  reminders: Reminder[];
  payments: PaymentRecord[];
  calendarState: CalendarSyncState;
  onSaveProfile: (updates: { displayName: string; phone: string }) => Promise<void>;
  onSaveSettings: (updates: Partial<Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  onAddCategory: (name: string, kind: 'payment' | 'activity', color: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onRemoveDevice: (id: string) => Promise<void>;
  onRestoreBackup: (
    jsonText: string,
    options?: { onProgress?: (progress: RestoreProgress) => void; signal?: AbortSignal }
  ) => Promise<{
    remindersRestored: number;
    paymentsRestored: number;
    categoriesRestored: number;
    cancelled?: boolean;
  }>;
  onConnectCalendar: () => Promise<string>;
  onSyncAllCalendar: () => Promise<string>;
  onResyncAllCalendar: (options?: {
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }) => Promise<string>;
  onPullCalendarChanges: () => Promise<{
    ok: boolean;
    changes: CalendarPullChange[];
    message: string;
  }>;
  onApplyPulledCalendarChange: (change: CalendarPullChange) => Promise<void>;
  onRetryFailedCalendar: () => Promise<string>;
  onDisconnectCalendar: () => void;
  onRemoveAllCalendarEvents: () => Promise<string>;
  onSignOut: () => Promise<void>;
}

export const ProfileSettingsPage: React.FC<ProfileSettingsPageProps> = ({
  mode,
  profile,
  settings,
  devices,
  customCategories,
  reminders,
  payments,
  calendarState,
  onSaveProfile,
  onSaveSettings,
  onAddCategory,
  onDeleteCategory,
  onRemoveDevice,
  onRestoreBackup,
  onConnectCalendar,
  onSyncAllCalendar,
  onResyncAllCalendar,
  onPullCalendarChanges,
  onApplyPulledCalendarChange,
  onRetryFailedCalendar,
  onDisconnectCalendar,
  onRemoveAllCalendarEvents,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [newCatName, setNewCatName] = useState('');
  const [newCatKind, setNewCatKind] = useState<'payment' | 'activity'>('payment');
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [calendarBusy, setCalendarBusy] = useState<string | null>(null);
  const [resyncProgress, setResyncProgress] = useState<BulkSyncProgress | null>(null);
  const resyncAbortRef = useRef<AbortController | null>(null);
  const [restoreProgress, setRestoreProgress] = useState<RestoreProgress | null>(null);
  const restoreAbortRef = useRef<AbortController | null>(null);
  const [pulledChanges, setPulledChanges] = useState<CalendarPullChange[]>([]);
  const [pullModalOpen, setPullModalOpen] = useState(false);
  const [applyingChangeId, setApplyingChangeId] = useState<string | null>(null);
  const [confirmRemoveModalOpen, setConfirmRemoveModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Settings local controlled copy
  const [defaultReminderTime, setDefaultReminderTime] = useState(settings.defaultReminderTime);
  const [sevenDayReminderEnabled, setSevenDayReminderEnabled] = useState(settings.sevenDayReminderEnabled);
  const [dailyNotificationEnabled, setDailyNotificationEnabled] = useState(settings.dailyNotificationEnabled);
  const [overdueAlertsEnabled, setOverdueAlertsEnabled] = useState(settings.overdueAlertsEnabled);
  const [pushNotifications, setPushNotifications] = useState(settings.pushNotifications);
  const [inAppNotifications, setInAppNotifications] = useState(settings.inAppNotifications);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [dateFormat, setDateFormat] = useState<DateFormatOption>(settings.dateFormat);
  const [currency, setCurrency] = useState<CurrencyCode>(settings.currency);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [googleCalendarSyncEnabled, setGoogleCalendarSyncEnabled] = useState(
    settings.googleCalendarSyncEnabled !== false
  );
  const [googleCalendarId, setGoogleCalendarId] = useState(settings.googleCalendarId || 'primary');
  const [googleCalendarRemindersEnabled, setGoogleCalendarRemindersEnabled] = useState(
    settings.googleCalendarRemindersEnabled !== false
  );
  const [recreateDeletedEvents, setRecreateDeletedEvents] = useState(settings.recreateDeletedEvents !== false);

  useEffect(() => {
    setDefaultReminderTime(settings.defaultReminderTime);
    setSevenDayReminderEnabled(settings.sevenDayReminderEnabled);
    setDailyNotificationEnabled(settings.dailyNotificationEnabled);
    setOverdueAlertsEnabled(settings.overdueAlertsEnabled);
    setPushNotifications(settings.pushNotifications);
    setInAppNotifications(settings.inAppNotifications);
    setTimezone(settings.timezone);
    setDateFormat(settings.dateFormat);
    setCurrency(settings.currency);
    setTheme(settings.theme);
    setGoogleCalendarSyncEnabled(settings.googleCalendarSyncEnabled !== false);
    setGoogleCalendarId(settings.googleCalendarId || 'primary');
    setGoogleCalendarRemindersEnabled(settings.googleCalendarRemindersEnabled !== false);
    setRecreateDeletedEvents(settings.recreateDeletedEvents !== false);
  }, [settings]);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName ?? '');
      setPhone(profile.phone ?? '');
    }
  }, [profile]);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveProfile({ displayName, phone });
      setFeedback('Profile updated and synchronized across your devices.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings({
        defaultReminderTime,
        sevenDayReminderEnabled,
        dailyNotificationEnabled,
        overdueAlertsEnabled,
        emailNotifications: false,
        pushNotifications,
        inAppNotifications,
        timezone,
        dateFormat,
        currency,
        theme,
        googleCalendarSyncEnabled,
        googleCalendarId: googleCalendarId.trim() || 'primary',
        googleCalendarRemindersEnabled,
        recreateDeletedEvents,
      });
      setFeedback('Settings saved to cloud and synced across devices.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadBackup = () => {
    const json = buildUserBackupJson(settings, customCategories, reminders, payments);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MyReminder_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback('Full JSON backup downloaded safely (excludes Google Calendar sync tokens and event IDs).');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || restoreProgress) return;
    setFeedback(null);
    const controller = new AbortController();
    restoreAbortRef.current = controller;
    setRestoreProgress({ phase: 'settings', completed: 0, total: 1, cancelled: false });
    try {
      const text = await file.text();
      const res = await onRestoreBackup(text, {
        signal: controller.signal,
        onProgress: (p) => setRestoreProgress(p),
      });
      setFeedback(
        res.cancelled
          ? `Restore cancelled after ${res.remindersRestored} reminders, ${res.paymentsRestored} payments, and ${res.categoriesRestored} categories.`
          : `Restore complete: ${res.remindersRestored} reminders, ${res.paymentsRestored} payment records, and ${res.categoriesRestored} custom categories imported.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to restore backup file.');
    } finally {
      restoreAbortRef.current = null;
      setRestoreProgress(null);
      e.target.value = '';
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim() || actionBusy) return;
    setActionBusy('add_cat');
    setFeedback(null);
    try {
      await onAddCategory(newCatName.trim(), newCatKind, newCatKind === 'payment' ? '#2563EB' : '#4F46E5');
      setNewCatName('');
      setFeedback('Custom category added.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to add category.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleDeleteCategorySafe = async (id: string) => {
    if (actionBusy) return;
    setActionBusy(`del_cat_${id}`);
    try {
      await onDeleteCategory(id);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to delete category.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRemoveDeviceSafe = async (id: string) => {
    if (actionBusy) return;
    setActionBusy(`del_dev_${id}`);
    try {
      await onRemoveDevice(id);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to remove device.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSignOutSafe = async () => {
    if (actionBusy) return;
    setActionBusy('signout');
    try {
      await onSignOut();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to sign out.');
      setActionBusy(null);
    }
  };

  const runCalendarAction = async (key: string, fn: () => Promise<string>) => {
    if (calendarBusy) return;
    setCalendarBusy(key);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Google Calendar action failed.');
    } finally {
      setCalendarBusy(null);
    }
  };

  const handleResyncAll = async () => {
    if (calendarBusy) return;
    const controller = new AbortController();
    resyncAbortRef.current = controller;
    setCalendarBusy('resync');
    setFeedback(null);
    setResyncProgress({ completed: 0, total: Math.max(1, reminders.length), succeeded: 0, failed: 0, cancelled: false });
    try {
      const msg = await onResyncAllCalendar({
        signal: controller.signal,
        onProgress: (p) => setResyncProgress(p),
      });
      setFeedback(msg);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Resync failed.');
    } finally {
      resyncAbortRef.current = null;
      setResyncProgress(null);
      setCalendarBusy(null);
    }
  };

  const handlePullChanges = async () => {
    if (calendarBusy) return;
    setCalendarBusy('pull');
    setFeedback(null);
    try {
      const result = await onPullCalendarChanges();
      setFeedback(result.message);
      if (result.ok && result.changes.length > 0) {
        setPulledChanges(result.changes);
        setPullModalOpen(true);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to pull changes from Google Calendar.');
    } finally {
      setCalendarBusy(null);
    }
  };

  const handleAcceptPulledChange = async (change: CalendarPullChange) => {
    if (applyingChangeId) return;
    setApplyingChangeId(change.reminderId);
    try {
      await onApplyPulledCalendarChange(change);
      setPulledChanges((prev) => prev.filter((c) => c.reminderId !== change.reminderId));
      setFeedback(`Applied Google Calendar ${change.changeType === 'deleted' ? 'deletion' : 'update'} for "${change.currentTitle}".`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to apply calendar change.');
    } finally {
      setApplyingChangeId(null);
    }
  };

  const calendarStatusText =
    calendarState.status === 'connected'
      ? 'Connected'
      : calendarState.status === 'connecting'
        ? 'Connecting...'
        : calendarState.status === 'needs_reconnect'
          ? 'Needs reconnect'
          : calendarState.status === 'error'
            ? 'Error'
            : 'Not connected';

  const calendarStatusColor =
    calendarState.status === 'connected'
      ? 'text-emerald-600 dark:text-emerald-400'
      : calendarState.status === 'needs_reconnect'
        ? 'text-amber-600 dark:text-amber-400'
        : calendarState.status === 'error'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-500 dark:text-slate-400';

  if (mode === 'profile') {
    return (
      <div className="max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Profile</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Manage your personal identity, custom categories, and synced account details.
            </p>
          </div>
          <button
            type="button"
            disabled={actionBusy === 'signout'}
            onClick={() => void handleSignOutSafe()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {actionBusy === 'signout' ? 'Signing out...' : 'Sign Out'}
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-4 py-3 text-xs text-blue-900 dark:text-blue-200">
            {feedback}
          </div>
        )}

        <form
          onSubmit={handleProfileSubmit}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
        >
          <div className="flex items-center gap-4">
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-blue-600 text-white flex items-center justify-center text-lg font-bold">
                {(profile?.displayName || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {profile?.displayName || 'MyReminder User'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {profile?.email} · Google Verified Account
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Phone Number (optional)
              </label>
              <input
                type="tel"
                maxLength={30}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Update Profile'}
            </button>
          </div>
        </form>

        {/* Custom Categories */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Custom Categories</h2>
          <form onSubmit={handleCreateCategory} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={60}
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="e.g., Mutual Fund SIP, School Fees, Property Tax"
              className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
            <select
              value={newCatKind}
              onChange={(e) => setNewCatKind(e.target.value as 'payment' | 'activity')}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="payment">Payment</option>
              <option value="activity">Activity</option>
            </select>
            <button
              type="submit"
              disabled={actionBusy !== null}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>

          {customCategories.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All 18 standard categories are built in. Add custom categories above whenever needed.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {customCategories.map((cat) => (
                <div key={cat.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{cat.name}</span>
                    <span className="ml-2 text-xs text-slate-400 capitalize">· {cat.kind}</span>
                  </div>
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => void handleDeleteCategorySafe(cat.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 disabled:opacity-50 cursor-pointer"
                    aria-label={`Delete ${cat.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // Settings Mode (Page 13)
  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Settings</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure Google Calendar sync, daily reminder time, timezone, currency, appearance, and backups.
          </p>
        </div>
        <PWAInstallButton showGuideFallback />
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-4 py-3 text-xs text-blue-900 dark:text-blue-200"
        >
          {feedback}
        </div>
      )}

      {/* Google Calendar Integration Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CalendarCheck2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Google Calendar Sync</h2>
              <span className={`text-xs font-semibold ${calendarStatusColor}`}>· {calendarStatusText}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Automatically creates, updates, completes, and removes MyReminder events on your Google Calendar
              directly from your browser. Automatic sync is <strong>one-way (MyReminder &rarr; Google Calendar)</strong>;
              use <strong>Pull changes</strong> below anytime you edit or delete an event inside Google Calendar.
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {calendarState.accountEmail && <span>Account: {calendarState.accountEmail}</span>}
              {calendarState.lastSyncAt && (
                <span>Last sync: {calendarState.lastSyncAt.slice(0, 16).replace('T', ' ')}</span>
              )}
              <span>Pending: {calendarState.pendingCount}</span>
              <span>Failed: {calendarState.failedCount}</span>
            </div>
            {calendarState.lastError && (
              <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">{calendarState.lastError}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {calendarState.status !== 'connected' ? (
              <button
                type="button"
                disabled={calendarBusy !== null}
                onClick={() => void runCalendarAction('connect', onConnectCalendar)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
              >
                <CalendarCheck2 className="w-3.5 h-3.5" />
                {calendarBusy === 'connect'
                  ? 'Connecting...'
                  : calendarState.status === 'needs_reconnect'
                    ? 'Reconnect Google Calendar'
                    : 'Connect Google Calendar'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={calendarBusy !== null || calendarState.isSyncing}
                  onClick={() => void handleResyncAll()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${calendarBusy === 'resync' || calendarState.isSyncing ? 'animate-spin' : ''}`} />
                  Resync all
                </button>
                <button
                  type="button"
                  disabled={calendarBusy !== null || calendarState.isSyncing}
                  onClick={() => void handlePullChanges()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  {calendarBusy === 'pull' ? 'Checking...' : 'Pull changes'}
                </button>
                {calendarState.failedCount > 0 && (
                  <button
                    type="button"
                    disabled={calendarBusy !== null}
                    onClick={() => void runCalendarAction('retry', onRetryFailedCalendar)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                  >
                    Retry failed ({calendarState.failedCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDisconnectCalendar();
                    setFeedback('Google Calendar disconnected for this session. Existing calendar events were kept.');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              </>
            )}
          </div>
        </div>

        {resyncProgress && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 p-3 flex items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 mb-1">
                <span>Reconciling reminders with Google Calendar...</span>
                <span className="font-mono tabular-nums">
                  {resyncProgress.completed}/{resyncProgress.total}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((resyncProgress.completed / Math.max(1, resyncProgress.total)) * 100))}%`,
                  }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => resyncAbortRef.current?.abort()}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Need a clean slate? You can delete only the events created by MyReminder from your Google Calendar without
            deleting your reminders in this app.
          </p>
          <button
            type="button"
            disabled={calendarBusy !== null || calendarState.status !== 'connected'}
            onClick={() => setConfirmRemoveModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remove all MyReminder events from calendar
          </button>
        </div>
      </section>

      <form onSubmit={handleSettingsSubmit} className="space-y-6">
        {/* Regional & Display */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Regional, Currency &amp; Theme
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Date Format
              </label>
              <select
                value={dateFormat}
                onChange={(e) => setDateFormat(e.target.value as DateFormatOption)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="DD MMM YYYY">15 Dec 2026</option>
                <option value="YYYY-MM-DD">2026-12-15</option>
                <option value="DD/MM/YYYY">15/12/2026</option>
                <option value="MM/DD/YYYY">12/15/2026</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default Reminder Time
              </label>
              <input
                type="time"
                value={defaultReminderTime}
                onChange={(e) => setDefaultReminderTime(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="pt-2">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">Theme Preference</div>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  { id: 'light', label: 'Light', icon: Sun },
                  { id: 'dark', label: 'Dark', icon: Moon },
                  { id: 'system', label: 'System', icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTheme(opt.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      theme === opt.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Calendar & Notification Preferences */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Calendar Sync &amp; Notification Preferences
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-700 dark:text-slate-200">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={googleCalendarSyncEnabled}
                onChange={(e) => setGoogleCalendarSyncEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Auto-add my reminders to Google Calendar
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={googleCalendarRemindersEnabled}
                onChange={(e) => setGoogleCalendarRemindersEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Use Google Calendar reminders (7/5/3/1d + due time)
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={recreateDeletedEvents}
                onChange={(e) => setRecreateDeletedEvents(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Recreate event if manually deleted on Google Calendar
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={sevenDayReminderEnabled}
                onChange={(e) => setSevenDayReminderEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Enable 7-day automatic daily reminders
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dailyNotificationEnabled}
                onChange={(e) => setDailyNotificationEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Enable daily notification engine
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={overdueAlertsEnabled}
                onChange={(e) => setOverdueAlertsEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Send overdue daily follow-up alerts
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={inAppNotifications}
                onChange={(e) => setInAppNotifications(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              In-App notification feed
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={pushNotifications}
                onChange={(e) => setPushNotifications(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Browser notifications (when app is open)
            </label>
          </div>

          <div className="max-w-sm pt-1">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Target Google Calendar ID
            </label>
            <input
              type="text"
              maxLength={256}
              value={googleCalendarId}
              onChange={(e) => setGoogleCalendarId(e.target.value)}
              placeholder="primary"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Defaults to <code className="font-mono">primary</code> (your main Google Calendar).
            </p>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </section>
      </form>

      {/* Registered Synced Devices */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Registered Devices ({devices.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Devices currently synchronized with your MyReminder cloud account.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {devices.map((dev) => (
            <div key={dev.id} className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {dev.deviceName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {dev.isStandalone ? 'Installed PWA' : 'Web Browser'} · Browser Alerts:{' '}
                    {dev.pushEnabled ? 'Granted' : 'Off'} · Synced {dev.lastSyncAt.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => void handleRemoveDeviceSafe(dev.id)}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 disabled:opacity-50 cursor-pointer"
                aria-label={`Remove ${dev.deviceName}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Backup & Recovery */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Backup &amp; Recovery</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Download a complete JSON snapshot of your reminders, payment ledger, custom categories, and settings, or
            restore from a previous backup. Restored reminders automatically sync to Google Calendar in safe throttled
            batches.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Full Backup (.json)
          </button>

          <label
            className={`inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer ${
              restoreProgress ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <Upload className="w-4 h-4" />
            {restoreProgress ? 'Restoring...' : 'Restore from Backup (.json)'}
            <input
              type="file"
              accept=".json"
              disabled={Boolean(restoreProgress)}
              onChange={handleRestoreFile}
              className="hidden"
            />
          </label>
        </div>

        {restoreProgress && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 p-3 flex items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 mb-1">
                <span className="capitalize">Restoring {restoreProgress.phase}...</span>
                <span className="font-mono tabular-nums">
                  {restoreProgress.completed}/{restoreProgress.total}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((restoreProgress.completed / Math.max(1, restoreProgress.total)) * 100))}%`,
                  }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => restoreAbortRef.current?.abort()}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </section>

      {/* Approval Modal for Pulled Google Calendar Changes */}
      {pullModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pull-cal-changes-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[85vh] flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="pull-cal-changes-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Changes Detected on Google Calendar
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Review each edit or deletion made directly in Google Calendar before applying it to MyReminder.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPullModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close calendar changes dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pulledChanges.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                All detected changes have been reviewed.
              </div>
            ) : (
              <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {pulledChanges.map((change) => (
                  <div key={change.reminderId} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-semibold uppercase ${
                            change.changeType === 'deleted'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {change.changeType === 'deleted' ? 'Deleted in Calendar' : 'Edited in Calendar'}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {change.currentTitle}
                        </span>
                      </div>
                      {change.changeType === 'deleted' ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Accepting will delete this reminder from MyReminder. Ignore to keep it locally.
                        </p>
                      ) : (
                        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5 font-mono tabular-nums">
                          {change.remoteTitle && change.remoteTitle !== change.currentTitle && (
                            <div>
                              Title: {change.currentTitle} &rarr; <strong>{change.remoteTitle}</strong>
                            </div>
                          )}
                          {change.remoteDueDate && change.remoteDueDate !== change.currentDueDate && (
                            <div>
                              Date: {change.currentDueDate} &rarr; <strong>{change.remoteDueDate}</strong>
                            </div>
                          )}
                          {change.remoteDueTime && change.remoteDueTime !== change.currentDueTime && (
                            <div>
                              Time: {change.currentDueTime} &rarr; <strong>{change.remoteDueTime}</strong>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={applyingChangeId !== null}
                        onClick={() => void handleAcceptPulledChange(change)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer ${
                          change.changeType === 'deleted'
                            ? 'bg-rose-600 hover:bg-rose-700'
                            : 'bg-blue-600 hover:bg-blue-700'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={applyingChangeId !== null}
                        onClick={() =>
                          setPulledChanges((prev) => prev.filter((c) => c.reminderId !== change.reminderId))
                        }
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Ignore
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPullModalOpen(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal for Deleting All MyReminder Events from Google Calendar */}
      {confirmRemoveModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-cal-events-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="remove-cal-events-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Remove MyReminder events from Google Calendar?
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  This will permanently delete all events previously created by MyReminder on your{' '}
                  <code className="font-mono">{settings.googleCalendarId || 'primary'}</code> Google Calendar. Your
                  personal calendar events and all reminders stored inside MyReminder will not be deleted.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveModalOpen(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={calendarBusy === 'remove'}
                onClick={() => {
                  setConfirmRemoveModalOpen(false);
                  void runCalendarAction('remove', onRemoveAllCalendarEvents);
                }}
                className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                Confirm Delete from Calendar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
