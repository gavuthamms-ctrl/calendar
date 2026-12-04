import React, { useState } from 'react';
import {
  Download,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Save,
  Smartphone,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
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
import { buildUserBackupJson } from '../lib/firestoreService.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface ProfileSettingsPageProps {
  mode: 'profile' | 'settings';
  profile: UserProfile | null;
  settings: UserSettings;
  devices: DeviceRecord[];
  customCategories: CustomCategory[];
  reminders: Reminder[];
  payments: PaymentRecord[];
  onSaveProfile: (updates: { displayName: string; phone: string }) => Promise<void>;
  onSaveSettings: (updates: Partial<Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  onAddCategory: (name: string, kind: 'payment' | 'activity', color: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onRemoveDevice: (id: string) => Promise<void>;
  onRestoreBackup: (jsonText: string) => Promise<{ remindersRestored: number; paymentsRestored: number; categoriesRestored: number }>;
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
  onSaveProfile,
  onSaveSettings,
  onAddCategory,
  onDeleteCategory,
  onRemoveDevice,
  onRestoreBackup,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [newCatName, setNewCatName] = useState('');
  const [newCatKind, setNewCatKind] = useState<'payment' | 'activity'>('payment');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Settings local controlled copy
  const [defaultReminderTime, setDefaultReminderTime] = useState(settings.defaultReminderTime);
  const [sevenDayReminderEnabled, setSevenDayReminderEnabled] = useState(settings.sevenDayReminderEnabled);
  const [dailyNotificationEnabled, setDailyNotificationEnabled] = useState(settings.dailyNotificationEnabled);
  const [overdueAlertsEnabled, setOverdueAlertsEnabled] = useState(settings.overdueAlertsEnabled);
  const [emailNotifications, setEmailNotifications] = useState(settings.emailNotifications);
  const [pushNotifications, setPushNotifications] = useState(settings.pushNotifications);
  const [inAppNotifications, setInAppNotifications] = useState(settings.inAppNotifications);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [dateFormat, setDateFormat] = useState<DateFormatOption>(settings.dateFormat);
  const [currency, setCurrency] = useState<CurrencyCode>(settings.currency);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveProfile({ displayName, phone });
      setFeedback('Profile updated and synchronized across your devices.');
    } finally {
      setSaving(false);
    }
  };

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings({
        defaultReminderTime,
        sevenDayReminderEnabled,
        dailyNotificationEnabled,
        overdueAlertsEnabled,
        emailNotifications,
        pushNotifications,
        inAppNotifications,
        timezone,
        dateFormat,
        currency,
        theme,
      });
      setFeedback('Settings saved to cloud and synced across devices.');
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
    setFeedback('Full JSON backup downloaded safely.');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const text = await file.text();
      const res = await onRestoreBackup(text);
      setFeedback(
        `Restore complete: ${res.remindersRestored} reminders, ${res.paymentsRestored} payment records, and ${res.categoriesRestored} custom categories imported.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to restore backup file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    await onAddCategory(newCatName.trim(), newCatKind, newCatKind === 'payment' ? '#2563EB' : '#4F46E5');
    setNewCatName('');
    setFeedback('Custom category added.');
  };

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
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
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
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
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
                    onClick={() => void onDeleteCategory(cat.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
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
            Configure daily reminder time, timezone, currency, appearance, synced devices, and backups.
          </p>
        </div>
        <PWAInstallButton showGuideFallback />
      </div>

      {feedback && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-4 py-3 text-xs text-blue-900 dark:text-blue-200">
          {feedback}
        </div>
      )}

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

        {/* Notification Preferences */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3.5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Seven-Day Engine &amp; Notification Channels
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-700 dark:text-slate-200">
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
              Browser &amp; PWA Push notifications
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={emailNotifications}
                onChange={(e) => setEmailNotifications(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Email notifications (requires server SMTP)
            </label>
          </div>

          <div className="pt-3 flex justify-end">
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
                    {dev.isStandalone ? 'Installed PWA' : 'Web Browser'} · Push:{' '}
                    {dev.pushEnabled ? 'Enabled' : 'Off'} · Synced {dev.lastSyncAt.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void onRemoveDevice(dev.id)}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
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
            restore from a previous backup.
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

          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <Upload className="w-4 h-4" />
            Restore from Backup (.json)
            <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
          </label>
        </div>
      </section>
    </div>
  );
};
