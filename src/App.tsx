import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  Bell,
  Calendar,
  CalendarCheck2,
  CalendarRange,
  CheckCircle2,
  Clock,
  CreditCard,
  LayoutDashboard,
  ListTodo,
  Menu,
  Moon,
  Plus,
  PlusCircle,
  Search,
  Settings,
  Sun,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  CalendarPullChange,
  CustomCategory,
  DEFAULT_USER_SETTINGS,
  DeviceRecord,
  NavPage,
  NotificationLog,
  PaymentRecord,
  Reminder,
  UserProfile,
  UserSettings,
} from './types.ts';
import { auth, classifyFirestoreError } from './lib/firebase.ts';
import { consumeRedirectAuthResult } from './lib/authHelpers.ts';
import {
  applyPulledCalendarChange,
  completeReminderAndHandleRecurrence,
  createCustomCategory,
  createPaymentRecord,
  createReminder,
  deleteCustomCategory,
  deleteDeviceRecord,
  deletePaymentRecordById,
  deleteReminderById,
  ensureUserBootstrap,
  markNotificationRead,
  postponeReminder,
  ReminderInput,
  reopenReminder,
  restoreUserBackupJson,
  RestoreProgress,
  retryNotificationLog,
  runSevenDayEngineSync,
  snoozeNotificationLog,
  snoozeReminder,
  subscribeCustomCategories,
  subscribeDevices,
  subscribeNotificationLogs,
  subscribePaymentHistory,
  subscribeReminders,
  subscribeUserProfile,
  subscribeUserSettings,
  togglePaymentRecordStatus,
  updatePaymentRecord,
  updateReminderDetails,
  updateReminderGoogleSyncMeta,
  updateUserProfileData,
  updateUserSettingsData,
} from './lib/firestoreService.ts';
import {
  acceptCalendarAccessToken,
  BulkSyncProgress,
  CalendarSyncState,
  connectGoogleCalendarWithPopup,
  deriveGlobalSyncStatus,
  disconnectGoogleCalendar,
  getCalendarSyncState,
  hasActiveCalendarToken,
  initCalendarSyncLifecycleListeners,
  markCalendarNeedsReconnect,
  pullChangesFromGoogleCalendar,
  reconcilePendingCalendarSyncs,
  registerCalendarSyncContext,
  removeAllMyReminderCalendarEvents,
  resetCalendarSyncOnSignOut,
  resyncAllRemindersWithCalendar,
  subscribeCalendarSyncState,
  syncAllRemindersToCalendar,
} from './lib/googleCalendar.ts';
import { diffCalendarDays, getTodayInTimezone } from './lib/reminderEngine.ts';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { CalendarPage } from './components/CalendarPage.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { NotificationsPage } from './components/NotificationsPage.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PaymentsPage } from './components/PaymentsPage.tsx';
import { ProfileSettingsPage } from './components/ProfileSettingsPage.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PWAUpdateBanner } from './components/PWAUpdateBanner.tsx';
import { QuickAddModal } from './components/QuickAddModal.tsx';
import { ReminderFormPage } from './components/ReminderFormPage.tsx';
import { RemindersListPage } from './components/RemindersListPage.tsx';
import { ReportsPage } from './components/ReportsPage.tsx';

interface NavGroup {
  label: string;
  items: { id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'add-reminder', label: 'Add Reminder', icon: PlusCircle },
      { id: 'all-reminders', label: 'All Reminders', icon: ListTodo },
    ],
  },
  {
    label: 'Schedule & Tracking',
    items: [
      { id: 'calendar', label: 'Monthly Calendar', icon: Calendar },
      { id: 'weekly', label: 'Weekly Planner', icon: CalendarRange },
      { id: 'payments', label: 'Payments', icon: CreditCard },
      { id: 'upcoming', label: 'Upcoming', icon: Clock },
      { id: 'overdue', label: 'Overdue', icon: AlertCircle },
      { id: 'completed', label: 'Completed', icon: CheckCircle2 },
    ],
  },
  {
    label: 'Insights & Account',
    items: [
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
      { id: 'profile', label: 'Profile', icon: UserIcon },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

function MyReminderWorkspace() {
  const isOnline = useOnlineStatus();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [redirectAuthError, setRedirectAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>({ ownerId: '', ...DEFAULT_USER_SETTINGS });
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [notificationLogs, setNotificationLogs] = useState<NotificationLog[]>([]);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [calendarState, setCalendarState] = useState<CalendarSyncState>(() => getCalendarSyncState());
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [connectingCalendar, setConnectingCalendar] = useState(false);

  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);
  const [prefillDate, setPrefillDate] = useState<string | undefined>(undefined);
  const [prefillIsPayment, setPrefillIsPayment] = useState<boolean>(false);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | undefined>(undefined);

  const [globalSearch, setGlobalSearch] = useState('');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const engineRunningRef = useRef(false);
  const initialBackfillDoneRef = useRef(false);
  const reconnectCheckedRef = useRef(false);
  const authSessionIdRef = useRef(0);
  const lastListenerToastAtRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const showFriendlyError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const { userMessage } = classifyFirestoreError(err);
      showToast(userMessage || (err instanceof Error ? err.message : fallback));
    },
    [showToast]
  );

  // Global unhandled promise rejection listener (sanitizes tokens and surfaces a safe toast)
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (reason instanceof DOMException && reason.name === 'AbortError') {
        event.preventDefault();
        return;
      }
      const rawMsg = reason instanceof Error ? reason.message : String(reason || '');
      const clean = rawMsg
        .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]')
        .replace(/ya29\.[A-Za-z0-9._\-]+/gi, '[redacted]')
        .slice(0, 180);
      console.error('Unhandled promise rejection:', clean);
      showToast('An unexpected background error occurred. Your local data is safe.');
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => window.removeEventListener('unhandledrejection', onUnhandledRejection);
  }, [showToast]);

  // Complete any in-flight Google OAuth signInWithRedirect / reauthenticateWithRedirect on app load
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const outcome = await consumeRedirectAuthResult();
      if (cancelled) return;
      if (outcome.error) {
        setRedirectAuthError(outcome.error);
      }
      if (outcome.accessToken) {
        await acceptCalendarAccessToken(outcome.accessToken, outcome.user?.email ?? null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Install calendar online/focus/visibilitychange/BroadcastChannel listeners and subscribe to state machine
  useEffect(() => {
    initCalendarSyncLifecycleListeners();
    return subscribeCalendarSyncState(setCalendarState);
  }, []);

  // Keep Google Calendar engine aware of latest uid, settings, and reminder failure counts
  useEffect(() => {
    registerCalendarSyncContext({
      uid: authUser?.uid ?? null,
      settings: settings.ownerId ? settings : null,
      persistMeta: updateReminderGoogleSyncMeta,
      reminders,
    });
  }, [authUser, settings, reminders]);

  // Apply light/dark theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = (mode: UserSettings['theme']) => {
      if (mode === 'dark') {
        root.classList.add('dark');
      } else if (mode === 'light') {
        root.classList.remove('dark');
      } else {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        root.classList.toggle('dark', prefersDark);
      }
    };
    apply(settings.theme);
  }, [settings.theme]);

  // Listen for Firebase Auth state & wire real-time Firestore listeners safely (race-proof)
  useEffect(() => {
    let unsubs: (() => void)[] = [];

    const onListenerError = (friendlyMessage: string) => {
      const now = Date.now();
      if (now - lastListenerToastAtRef.current > 8000) {
        lastListenerToastAtRef.current = now;
        showToast(friendlyMessage);
      }
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      const sessionId = ++authSessionIdRef.current;
      unsubs.forEach((u) => u());
      unsubs = [];

      setAuthUser(user);
      setAuthReady(true);

      if (!user) {
        resetCalendarSyncOnSignOut();
        initialBackfillDoneRef.current = false;
        reconnectCheckedRef.current = false;
        setBannerDismissed(false);
        setProfile(null);
        setReminders([]);
        setPayments([]);
        setNotificationLogs([]);
        setCustomCategories([]);
        setDevices([]);
        return;
      }

      setRedirectAuthError(null);
      try {
        await ensureUserBootstrap(user);
      } catch (err) {
        if (authSessionIdRef.current === sessionId) {
          showFriendlyError(err, 'Could not initialize your workspace.');
        }
      }

      // Guard against sign-out or account switch racing with ensureUserBootstrap
      if (authSessionIdRef.current !== sessionId) {
        return;
      }

      unsubs = [
        subscribeUserProfile(user.uid, setProfile, onListenerError),
        subscribeUserSettings(user.uid, setSettings, onListenerError),
        subscribeReminders(user.uid, setReminders, onListenerError),
        subscribePaymentHistory(user.uid, setPayments, onListenerError),
        subscribeNotificationLogs(user.uid, setNotificationLogs, onListenerError),
        subscribeCustomCategories(user.uid, setCustomCategories, onListenerError),
        subscribeDevices(user.uid, setDevices, onListenerError),
      ];
    });

    return () => {
      authSessionIdRef.current++;
      unsubAuth();
      unsubs.forEach((u) => u());
    };
  }, [showToast, showFriendlyError]);

  // After a page reload, Firebase Auth persists the user session while the Google Calendar OAuth
  // token is kept strictly in memory. Surface the one-click Reconnect banner without opening
  // unsolicited background popups (which browsers block).
  useEffect(() => {
    if (!authUser || !settings.ownerId) return;
    if (settings.googleCalendarSyncEnabled === false) return;
    if (hasActiveCalendarToken() || reconnectCheckedRef.current) return;

    reconnectCheckedRef.current = true;
    markCalendarNeedsReconnect(authUser.email);
  }, [authUser, settings.ownerId, settings.googleCalendarSyncEnabled]);

  // Reconcile pending syncs & run one-time initial backfill of unsynced reminders once connected
  useEffect(() => {
    if (!authUser || !settings.ownerId || reminders.length === 0) return;
    if (settings.googleCalendarSyncEnabled === false) return;

    reconcilePendingCalendarSyncs(authUser.uid, reminders, settings);

    if (calendarState.status === 'connected' && !initialBackfillDoneRef.current) {
      initialBackfillDoneRef.current = true;
      const unsynced = reminders.filter(
        (r) => r.status !== 'cancelled' && r.addToGoogleCalendar !== false && !r.googleEventId
      );
      if (unsynced.length > 0) {
        void syncAllRemindersToCalendar(unsynced, settings, { onlyPendingOrFailed: true });
      }
    }
  }, [authUser, settings, reminders, calendarState.status]);

  const todayIso = useMemo(() => getTodayInTimezone(settings.timezone), [settings.timezone]);

  const runEngineNow = useCallback(async () => {
    if (!authUser || engineRunningRef.current || reminders.length === 0) return;
    engineRunningRef.current = true;
    try {
      const result = await runSevenDayEngineSync(
        authUser.uid,
        reminders,
        notificationLogs,
        settings
      );
      if (result.createdCount > 0) {
        showToast(`${result.createdCount} daily countdown reminder${result.createdCount === 1 ? '' : 's'} logged.`);
      }
    } finally {
      engineRunningRef.current = false;
    }
  }, [authUser, reminders, notificationLogs, settings, showToast]);

  // Automatically run the client-side 7-day deduplicated reminder engine
  useEffect(() => {
    if (!authUser || !settings.ownerId) return;
    const timer = window.setTimeout(() => {
      void runEngineNow();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [authUser, reminders, settings, runEngineNow]);

  const navigate = (page: NavPage, ctx?: { prefillDate?: string; isPayment?: boolean }) => {
    if (page === 'add-reminder') {
      setEditingReminder(null);
      setPrefillDate(ctx?.prefillDate);
      setPrefillIsPayment(Boolean(ctx?.isPayment));
    }
    if (page === 'calendar' && ctx?.prefillDate) {
      setCalendarFocusDate(ctx.prefillDate);
    }
    setActivePage(page);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveReminder = async (input: ReminderInput, existingId?: string) => {
    if (!authUser) return;
    if (existingId) {
      const outcome = await updateReminderDetails(
        authUser.uid,
        existingId,
        input,
        editingReminder,
        settings.timezone
      );
      showToast(
        outcome.conflictDetected && outcome.conflictNotice
          ? outcome.conflictNotice
          : 'Reminder updated and queued for Google Calendar sync.'
      );
    } else {
      await createReminder(authUser.uid, input, settings.timezone);
      showToast('Reminder created and synced across devices.');
    }
    setEditingReminder(null);
    setActivePage('all-reminders');
  };

  const handleCompleteReminder = async (rem: Reminder) => {
    if (!authUser) return;
    try {
      const { nextOccurrenceDate } = await completeReminderAndHandleRecurrence(
        authUser.uid,
        rem,
        payments,
        settings.timezone
      );
      if (nextOccurrenceDate) {
        showToast(`Marked completed. Next recurring occurrence scheduled for ${nextOccurrenceDate}.`);
      } else {
        showToast(`"${rem.title}" marked completed.`);
      }
    } catch (err) {
      showFriendlyError(err, 'Unable to complete reminder.');
    }
  };

  const handleReopenReminder = async (rem: Reminder) => {
    if (!authUser) return;
    try {
      await reopenReminder(authUser.uid, rem);
      showToast(`"${rem.title}" moved back to pending.`);
    } catch (err) {
      showFriendlyError(err, 'Unable to reopen reminder.');
    }
  };

  const handleDeleteReminder = async (rem: Reminder) => {
    if (!authUser) return;
    try {
      await deleteReminderById(authUser.uid, rem.id);
      showToast(`Deleted "${rem.title}".`);
    } catch (err) {
      showFriendlyError(err, 'Unable to delete reminder.');
    }
  };

  const handlePostponeReminder = async (rem: Reminder, days: number) => {
    if (!authUser) return;
    try {
      const nextDate = await postponeReminder(authUser.uid, rem, days);
      showToast(`Postponed "${rem.title}" to ${nextDate}.`);
    } catch (err) {
      showFriendlyError(err, 'Unable to postpone reminder.');
    }
  };

  const handleSnoozeReminder = async (rem: Reminder, hours: number) => {
    if (!authUser) return;
    try {
      const until = new Date(Date.now() + hours * 3600_000).toISOString();
      await snoozeReminder(authUser.uid, rem.id, until);
      showToast(`Snoozed "${rem.title}" for ${hours} hours.`);
    } catch (err) {
      showFriendlyError(err, 'Unable to snooze reminder.');
    }
  };

  const handleConnectCalendar = async (): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    setConnectingCalendar(true);
    try {
      const res = await connectGoogleCalendarWithPopup(authUser);
      if (res.connected) {
        setBannerDismissed(false);
        void syncAllRemindersToCalendar(reminders, settings, { onlyPendingOrFailed: true });
      }
      showToast(res.message);
      return res.message;
    } finally {
      setConnectingCalendar(false);
    }
  };

  const handleSyncAllCalendar = async (): Promise<string> => {
    const res = await syncAllRemindersToCalendar(reminders, settings);
    const msg =
      res.queued > 0
        ? `Synced ${res.queued} reminder${res.queued === 1 ? '' : 's'} with Google Calendar.`
        : 'All eligible reminders are already up to date.';
    showToast(msg);
    return msg;
  };

  const handleResyncAllCalendar = async (options?: {
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    const res = await resyncAllRemindersWithCalendar(authUser.uid, reminders, settings, options);
    showToast(res.message);
    return res.message;
  };

  const handlePullCalendarChanges = async (): Promise<{
    ok: boolean;
    changes: CalendarPullChange[];
    message: string;
  }> => {
    if (!authUser) {
      return { ok: false, changes: [], message: 'Please sign in first.' };
    }
    const res = await pullChangesFromGoogleCalendar(authUser.uid, reminders, settings);
    showToast(res.message);
    return res;
  };

  const handleApplyPulledCalendarChange = async (change: CalendarPullChange): Promise<void> => {
    if (!authUser) return;
    const rem = reminders.find((r) => r.id === change.reminderId);
    if (!rem) return;
    await applyPulledCalendarChange(authUser.uid, rem, change);
  };

  const handleRetryFailedCalendar = async (): Promise<string> => {
    const res = await syncAllRemindersToCalendar(reminders, settings, { onlyPendingOrFailed: true });
    const msg =
      res.queued > 0
        ? `Retried ${res.queued} pending or failed calendar sync${res.queued === 1 ? '' : 's'}.`
        : 'No failed calendar syncs to retry.';
    showToast(msg);
    return msg;
  };

  const handleRemoveAllCalendarEvents = async (): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    const res = await removeAllMyReminderCalendarEvents(authUser.uid, reminders, settings);
    showToast(res.message);
    return res.message;
  };

  const overdueCount = useMemo(
    () => reminders.filter((r) => r.status === 'pending' && diffCalendarDays(todayIso, r.dueDate) < 0).length,
    [reminders, todayIso]
  );

  const unreadNotificationsCount = useMemo(
    () => notificationLogs.filter((n) => !n.read).length,
    [notificationLogs]
  );

  const toggleQuickTheme = () => {
    if (!authUser) return;
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    void updateUserSettingsData(authUser.uid, { theme: nextTheme }).catch((err) =>
      showFriendlyError(err, 'Unable to save theme preference.')
    );
  };

  const globalSyncStatus = useMemo(
    () => deriveGlobalSyncStatus(calendarState, isOnline),
    [calendarState, isOnline]
  );

  const showReconnectBanner =
    settings.googleCalendarSyncEnabled !== false &&
    calendarState.status === 'needs_reconnect';

  const showConnectBanner =
    settings.googleCalendarSyncEnabled !== false &&
    calendarState.status === 'not_connected' &&
    !bannerDismissed;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
          <CalendarCheck2 className="w-5 h-5 text-blue-600 animate-pulse" />
          <span>Loading MyReminder...</span>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <AuthGate initialError={redirectAuthError} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <CalendarCheck2 className="w-4 h-4" />
          </div>
          <span className="text-base font-bold tracking-tight">MyReminder</span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activePage === item.id;
                  const badgeCount =
                    item.id === 'overdue'
                      ? overdueCount
                      : item.id === 'notifications'
                        ? unreadNotificationsCount
                        : 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {badgeCount > 0 && (
                        <span
                          className={`text-xs font-mono tabular-nums font-semibold ${
                            item.id === 'overdue'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {badgeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => navigate('profile')}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-left cursor-pointer"
          >
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                {(profile?.displayName || authUser.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {profile?.displayName || authUser.displayName || 'My Account'}
              </div>
              <div className="text-[11px] text-slate-400 truncate">{authUser.email}</div>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-20 h-14 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] -ml-1.5 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="lg:hidden text-base font-bold tracking-tight whitespace-nowrap shrink-0">
              MyReminder
            </span>

            <div className="hidden sm:flex items-center relative max-w-md w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => {
                  setGlobalSearch(e.target.value);
                  if (e.target.value.trim() && activePage !== 'all-reminders') {
                    setActivePage('all-reminders');
                  }
                }}
                placeholder="Search reminders, bills, categories, dates..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (globalSyncStatus === 'needs_reconnect') {
                  void handleConnectCalendar();
                } else {
                  navigate('settings');
                }
              }}
              className={`hidden md:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                globalSyncStatus === 'synced'
                  ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : globalSyncStatus === 'syncing'
                    ? 'border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                    : globalSyncStatus === 'needs_reconnect'
                      ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
              title={
                globalSyncStatus === 'needs_reconnect'
                  ? 'Click to reconnect Google Calendar'
                  : 'Google Calendar sync status'
              }
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  globalSyncStatus === 'synced'
                    ? 'bg-emerald-500'
                    : globalSyncStatus === 'syncing'
                      ? 'bg-blue-500 animate-pulse'
                      : globalSyncStatus === 'needs_reconnect'
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                }`}
              />
              <span>
                {globalSyncStatus === 'synced'
                  ? 'Synced'
                  : globalSyncStatus === 'syncing'
                    ? 'Syncing'
                    : globalSyncStatus === 'needs_reconnect'
                      ? 'Needs reconnect'
                      : 'Offline'}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleQuickTheme}
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Toggle dark mode"
              title="Toggle light/dark theme"
            >
              {settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setQuickAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Quick Add</span>
            </button>
          </div>
        </header>

        {/* Non-intrusive Google Calendar Reconnect / Connect Banner */}
        {(showReconnectBanner || showConnectBanner) && (
          <div
            role="status"
            className="border-b border-blue-200 dark:border-blue-900/70 bg-blue-50/80 dark:bg-blue-950/40 px-4 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-950 dark:text-blue-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CalendarCheck2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                {showReconnectBanner
                  ? `Google Calendar sync paused — reconnect to resume automatic event syncing${
                      calendarState.pendingCount > 0 ? ` (${calendarState.pendingCount} pending)` : ''
                    }.`
                  : 'Connect Google Calendar so every task and payment automatically appears on your calendar with 7-day reminders.'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={connectingCalendar}
                onClick={() => void handleConnectCalendar()}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {connectingCalendar
                  ? 'Connecting...'
                  : showReconnectBanner
                    ? 'Reconnect Google Calendar'
                    : 'Connect Google Calendar'}
              </button>
              {showConnectBanner && (
                <button
                  type="button"
                  onClick={() => setBannerDismissed(true)}
                  className="p-1 rounded-md text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer"
                  aria-label="Dismiss Google Calendar banner"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toast && (
          <div
            role="status"
            className="fixed top-16 right-4 z-50 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2.5 text-xs font-medium shadow-lg"
          >
            {toast}
          </div>
        )}

        {/* Active Page Canvas (Per-Route Error Boundary) */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <ErrorBoundary key={activePage} section={activePage} inline>
            {activePage === 'dashboard' && (
              <DashboardPage
                reminders={reminders}
                notificationLogs={notificationLogs}
                settings={settings}
                todayIso={todayIso}
                onNavigate={navigate}
                onComplete={handleCompleteReminder}
                onReopen={handleReopenReminder}
                onEdit={(rem) => {
                  setEditingReminder(rem);
                  setActivePage('add-reminder');
                }}
                onDelete={handleDeleteReminder}
                onPostpone={handlePostponeReminder}
                onSnooze={handleSnoozeReminder}
              />
            )}

            {activePage === 'add-reminder' && (
              <ReminderFormPage
                editingReminder={editingReminder}
                prefillDate={prefillDate}
                prefillIsPayment={prefillIsPayment}
                todayIso={todayIso}
                settings={settings}
                customCategories={customCategories}
                onSave={handleSaveReminder}
                onCancel={() => {
                  setEditingReminder(null);
                  setActivePage('dashboard');
                }}
              />
            )}

            {(activePage === 'all-reminders' ||
              activePage === 'upcoming' ||
              activePage === 'overdue' ||
              activePage === 'completed') && (
              <RemindersListPage
                mode={
                  activePage === 'all-reminders'
                    ? 'all'
                    : activePage === 'upcoming'
                      ? 'upcoming'
                      : activePage === 'overdue'
                        ? 'overdue'
                        : 'completed'
                }
                reminders={reminders}
                settings={settings}
                customCategories={customCategories}
                todayIso={todayIso}
                globalSearch={globalSearch}
                onAddNew={() => navigate('add-reminder')}
                onComplete={handleCompleteReminder}
                onReopen={handleReopenReminder}
                onEdit={(rem) => {
                  setEditingReminder(rem);
                  setActivePage('add-reminder');
                }}
                onDelete={handleDeleteReminder}
                onPostpone={handlePostponeReminder}
                onSnooze={handleSnoozeReminder}
              />
            )}

            {(activePage === 'calendar' || activePage === 'weekly') && (
              <CalendarPage
                mode={activePage === 'calendar' ? 'monthly' : 'weekly'}
                reminders={reminders}
                settings={settings}
                todayIso={todayIso}
                initialSelectedDate={calendarFocusDate}
                onAddOnDate={(iso) => navigate('add-reminder', { prefillDate: iso })}
                onComplete={handleCompleteReminder}
                onReopen={handleReopenReminder}
                onEdit={(rem) => {
                  setEditingReminder(rem);
                  setActivePage('add-reminder');
                }}
                onDelete={handleDeleteReminder}
                onPostpone={handlePostponeReminder}
                onSnooze={handleSnoozeReminder}
              />
            )}

            {activePage === 'payments' && (
              <PaymentsPage
                payments={payments}
                settings={settings}
                todayIso={todayIso}
                onCreatePayment={async (input) => {
                  await createPaymentRecord(authUser.uid, input);
                  showToast('Payment recorded.');
                }}
                onUpdatePayment={async (id, input) => {
                  await updatePaymentRecord(authUser.uid, id, input);
                  showToast('Payment updated.');
                }}
                onTogglePaid={async (pay, nextStatus) => {
                  await togglePaymentRecordStatus(
                    authUser.uid,
                    pay.id,
                    nextStatus,
                    todayIso,
                    pay.paymentReference
                  );
                  showToast(
                    nextStatus === 'paid'
                      ? `Marked "${pay.title}" as paid.`
                      : `Marked "${pay.title}" as pending.`
                  );
                }}
                onDeletePayment={async (id) => {
                  await deletePaymentRecordById(authUser.uid, id);
                  showToast('Payment record deleted.');
                }}
              />
            )}

            {activePage === 'notifications' && (
              <NotificationsPage
                logs={notificationLogs}
                settings={settings}
                calendarState={calendarState}
                onRunEngineNow={runEngineNow}
                onConnectCalendar={handleConnectCalendar}
                onSyncAllCalendar={handleSyncAllCalendar}
                onMarkRead={async (logId) => {
                  await markNotificationRead(authUser.uid, logId, true);
                }}
                onMarkAllRead={async () => {
                  for (const l of notificationLogs.filter((n) => !n.read)) {
                    await markNotificationRead(authUser.uid, l.id, true);
                  }
                  showToast('All notifications marked read.');
                }}
                onSnoozeLog={async (logId, hours) => {
                  const until = new Date(Date.now() + hours * 3600_000).toISOString();
                  await snoozeNotificationLog(authUser.uid, logId, until);
                  showToast('Notification snoozed.');
                }}
                onRetryLog={async (log) => {
                  const res = await retryNotificationLog(authUser.uid, log);
                  showToast(res.detail);
                }}
              />
            )}

            {activePage === 'reports' && (
              <ReportsPage
                reminders={reminders}
                payments={payments}
                settings={settings}
                todayIso={todayIso}
              />
            )}

            {(activePage === 'profile' || activePage === 'settings') && (
              <ProfileSettingsPage
                mode={activePage}
                profile={profile}
                settings={settings}
                devices={devices}
                customCategories={customCategories}
                reminders={reminders}
                payments={payments}
                calendarState={calendarState}
                onSaveProfile={async (updates) => {
                  await updateUserProfileData(authUser.uid, updates);
                }}
                onSaveSettings={async (updates) => {
                  await updateUserSettingsData(authUser.uid, updates);
                }}
                onAddCategory={async (name, kind, color) => {
                  await createCustomCategory(authUser.uid, name, kind, color);
                }}
                onDeleteCategory={async (id) => {
                  await deleteCustomCategory(authUser.uid, id);
                }}
                onRemoveDevice={async (id) => {
                  await deleteDeviceRecord(authUser.uid, id);
                }}
                onRestoreBackup={(
                  jsonText: string,
                  options?: { onProgress?: (progress: RestoreProgress) => void; signal?: AbortSignal }
                ) =>
                  restoreUserBackupJson(authUser.uid, jsonText, {
                    settings,
                    onProgress: options?.onProgress,
                    signal: options?.signal,
                  })
                }
                onConnectCalendar={handleConnectCalendar}
                onSyncAllCalendar={handleSyncAllCalendar}
                onResyncAllCalendar={handleResyncAllCalendar}
                onPullCalendarChanges={handlePullCalendarChanges}
                onApplyPulledCalendarChange={handleApplyPulledCalendarChange}
                onRetryFailedCalendar={handleRetryFailedCalendar}
                onDisconnectCalendar={disconnectGoogleCalendar}
                onRemoveAllCalendarEvents={handleRemoveAllCalendarEvents}
                onSignOut={async () => {
                  resetCalendarSyncOnSignOut();
                  await signOut(auth);
                }}
              />
            )}
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Drawer for all 13 pages */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
              <span className="font-bold text-base">MyReminder</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {NAV_GROUPS.map((group) => (
                <div key={group.label}>
                  <div className="px-2.5 mb-1 text-[11px] font-semibold text-slate-400">{group.label}</div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activePage === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                          active
                            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Fixed Bottom Navigation */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {(
            [
              { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
              { id: 'calendar', label: 'Calendar', icon: Calendar },
              { id: 'payments', label: 'Payments', icon: CreditCard },
              { id: 'notifications', label: 'Alerts', icon: Bell },
              { id: 'settings', label: 'Settings', icon: Settings },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activePage === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigate(tab.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] ${
                  active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium mt-0.5">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Floating Quick-Add Action Button */}
      <button
        type="button"
        onClick={() => setQuickAddOpen(true)}
        aria-label="Quick add reminder"
        title="Quick Add Reminder"
        className="fixed bottom-18 right-4 lg:bottom-6 lg:right-6 z-40 w-12 h-12 rounded-full bg-blue-600 text-white shadow-lg shadow-blue-600/25 hover:bg-blue-700 active:scale-95 transition-transform flex items-center justify-center cursor-pointer"
      >
        <Plus className="w-6 h-6" />
      </button>

      <QuickAddModal
        open={quickAddOpen}
        todayIso={todayIso}
        settings={settings}
        onClose={() => setQuickAddOpen(false)}
        onQuickSave={async (input) => {
          await createReminder(authUser.uid, input, settings.timezone);
          showToast(`Added "${input.title}".`);
        }}
        onOpenFullForm={() => navigate('add-reminder')}
      />

      <OfflineIndicator />
      <PWAUpdateBanner />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MyReminderWorkspace />
    </ErrorBoundary>
  );
}
