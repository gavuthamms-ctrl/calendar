import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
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
import { PaymentsPage } from './components/PaymentsPage.tsx';
import { ProfileSettingsPage } from './components/ProfileSettingsPage.tsx';
import { QuickAddModal } from './components/QuickAddModal.tsx';
import { ReminderFormPage } from './components/ReminderFormPage.tsx';
import { RemindersListPage } from './components/RemindersListPage.tsx';
import { ReportsPage } from './components/ReportsPage.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { CommandPalette } from './components/layout/CommandPalette.tsx';
import { EventDrawer } from './components/timeline/EventDrawer.tsx';
import { ToastItem, ToastTone } from './components/ui/Toast.tsx';

function reminderToInput(rem: Reminder, fallbackTz: string): ReminderInput {
  return {
    title: rem.title,
    description: rem.description || '',
    category: rem.category,
    isPayment: rem.isPayment,
    amount: rem.amount,
    currency: rem.currency,
    dueDate: rem.dueDate,
    dueTime: rem.dueTime,
    timezone: rem.timezone || fallbackTz,
    priority: rem.priority,
    repeatFrequency: rem.repeatFrequency,
    customIntervalDays: rem.customIntervalDays || 0,
    sevenDayReminderEnabled: rem.sevenDayReminderEnabled,
    notifyBrowser: rem.notifyBrowser,
    notifyPush: rem.notifyPush,
    notifyEmail: rem.notifyEmail,
    notifyInApp: rem.notifyInApp,
    notes: rem.notes || '',
    paymentReference: rem.paymentReference || '',
    attachmentName: rem.attachmentName || '',
    attachmentType: rem.attachmentType || '',
    attachmentSize: rem.attachmentSize || 0,
    attachmentDataUrl: rem.attachmentDataUrl || '',
    addToGoogleCalendar: rem.addToGoogleCalendar !== false,
  };
}

function MyReminderWorkspace() {
  const isOnline = useOnlineStatus();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [redirectAuthError, setRedirectAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>({ ownerId: '', ...DEFAULT_USER_SETTINGS });
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [remindersLoaded, setRemindersLoaded] = useState(false);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [notificationLogs, setNotificationLogs] = useState<NotificationLog[]>([]);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [calendarState, setCalendarState] = useState<CalendarSyncState>(() => getCalendarSyncState());
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [connectingCalendar, setConnectingCalendar] = useState(false);

  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);
  const [selectedReminderId, setSelectedReminderId] = useState<string | null>(null);
  const [prefillDate, setPrefillDate] = useState<string | undefined>(undefined);
  const [prefillIsPayment, setPrefillIsPayment] = useState<boolean>(false);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | undefined>(undefined);

  const [globalSearch] = useState('');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDate, setQuickAddDate] = useState<string | undefined>(undefined);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const engineRunningRef = useRef(false);
  const initialBackfillDoneRef = useRef(false);
  const reconnectCheckedRef = useRef(false);
  const authSessionIdRef = useRef(0);
  const lastListenerToastAtRef = useRef(0);
  const toastCounterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      message: string,
      options?: {
        tone?: ToastTone;
        undoLabel?: string;
        onUndo?: () => void | Promise<void>;
        durationMs?: number;
      }
    ) => {
      const id = `toast_${Date.now()}_${++toastCounterRef.current}`;
      const item: ToastItem = {
        id,
        message,
        tone: options?.tone ?? 'info',
        undoLabel: options?.undoLabel,
        onUndo: options?.onUndo,
      };
      setToasts((prev) => [...prev.slice(-3), item]);
      const timeoutMs = options?.durationMs ?? (options?.onUndo ? 6500 : 4500);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, timeoutMs);
    },
    []
  );

  const showToast = useCallback(
    (msg: string, tone: ToastTone = 'info') => {
      pushToast(msg, { tone });
    },
    [pushToast]
  );

  const showFriendlyError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const { userMessage } = classifyFirestoreError(err);
      pushToast(userMessage || (err instanceof Error ? err.message : fallback), { tone: 'error' });
    },
    [pushToast]
  );

  // Global Cmd/Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Global unhandled promise rejection listener (sanitizes tokens and ignores benign Vite HMR WebSocket closures)
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (reason instanceof DOMException && reason.name === 'AbortError') {
        event.preventDefault();
        return;
      }
      const rawMsg =
        reason instanceof Error
          ? `${reason.message} ${reason.stack || ''}`
          : typeof reason === 'string'
            ? reason
            : '';

      // Ignore Vite dev HMR WebSocket closures (HMR is disabled in this environment) and empty cancellation rejections
      if (
        !rawMsg.trim() ||
        /WebSocket closed without opened|@vite\/client|Failed to fetch dynamically imported module/i.test(rawMsg)
      ) {
        event.preventDefault();
        return;
      }

      const clean = (reason instanceof Error ? reason.message : rawMsg)
        .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]')
        .replace(/ya29\.[A-Za-z0-9._\-]+/gi, '[redacted]')
        .slice(0, 180);
      console.error('Unhandled promise rejection:', clean);
      pushToast('An unexpected background error occurred. Your local data is safe.', {
        tone: 'warning',
      });
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => window.removeEventListener('unhandledrejection', onUnhandledRejection);
  }, [pushToast]);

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
        pushToast(friendlyMessage, { tone: 'warning' });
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
        setRemindersLoaded(false);
        setSelectedReminderId(null);
        setPayments([]);
        setNotificationLogs([]);
        setCustomCategories([]);
        setDevices([]);
        return;
      }

      setRemindersLoaded(false);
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
        subscribeReminders(
          user.uid,
          (nextReminders) => {
            setReminders(nextReminders);
            setRemindersLoaded(true);
          },
          onListenerError
        ),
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
  }, [pushToast, showFriendlyError]);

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

  const selectedReminder = useMemo(
    () => (selectedReminderId ? reminders.find((r) => r.id === selectedReminderId) ?? null : null),
    [reminders, selectedReminderId]
  );

  const firstName = useMemo(() => {
    const raw = profile?.displayName || authUser?.displayName || authUser?.email?.split('@')[0] || 'there';
    return raw.trim().split(/\s+/)[0] || 'there';
  }, [profile?.displayName, authUser?.displayName, authUser?.email]);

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
        showToast(
          `${result.createdCount} daily countdown reminder${result.createdCount === 1 ? '' : 's'} logged.`,
          'info'
        );
      }
    } catch {
      // Non-fatal background sync error (e.g. transient offline state); will retry on next change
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

  const navigate = useCallback(
    (page: NavPage, ctx?: { prefillDate?: string; isPayment?: boolean }) => {
      if (page === 'add-reminder') {
        setEditingReminder(null);
        setPrefillDate(ctx?.prefillDate);
        setPrefillIsPayment(Boolean(ctx?.isPayment));
      }
      if ((page === 'calendar' || page === 'weekly') && ctx?.prefillDate) {
        setCalendarFocusDate(ctx.prefillDate);
      }
      setActivePage(page);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const openQuickAdd = useCallback((dateIso?: string) => {
    setQuickAddDate(dateIso);
    setQuickAddOpen(true);
  }, []);

  const handleSaveReminder = async (
    input: ReminderInput,
    existingId?: string,
    options?: { stayOnPage?: boolean }
  ) => {
    if (!authUser) return;
    if (existingId) {
      const existing = reminders.find((r) => r.id === existingId) ?? editingReminder;
      const outcome = await updateReminderDetails(
        authUser.uid,
        existingId,
        input,
        existing,
        settings.timezone
      );
      showToast(
        outcome.conflictDetected && outcome.conflictNotice
          ? outcome.conflictNotice
          : 'Reminder updated and synced with Google Calendar.',
        outcome.conflictDetected ? 'warning' : 'success'
      );
    } else {
      await createReminder(authUser.uid, input, settings.timezone);
      showToast(`Added "${input.title}" and synced across devices.`, 'success');
    }
    setEditingReminder(null);
    if (!options?.stayOnPage) {
      setActivePage('all-reminders');
    }
  };

  // Optimistic drag-to-reschedule (updates Firestore + patches Google Calendar, with Undo)
  const handleRescheduleReminder = useCallback(
    async (rem: Reminder, targetIsoDate: string) => {
      if (!authUser || rem.dueDate === targetIsoDate) return;
      const previousDate = rem.dueDate;

      setReminders((prev) =>
        prev.map((item) => (item.id === rem.id ? { ...item, dueDate: targetIsoDate } : item))
      );

      try {
        await updateReminderDetails(
          authUser.uid,
          rem.id,
          { ...reminderToInput(rem, settings.timezone), dueDate: targetIsoDate },
          rem,
          settings.timezone
        );

        pushToast(`Moved "${rem.title}" to ${targetIsoDate}.`, {
          tone: 'success',
          undoLabel: 'Undo',
          onUndo: async () => {
            setReminders((prev) =>
              prev.map((item) => (item.id === rem.id ? { ...item, dueDate: previousDate } : item))
            );
            await updateReminderDetails(
              authUser.uid,
              rem.id,
              { ...reminderToInput(rem, settings.timezone), dueDate: previousDate },
              { ...rem, dueDate: targetIsoDate },
              settings.timezone
            );
            showToast(`Restored "${rem.title}" to ${previousDate}.`, 'info');
          },
        });
      } catch (err) {
        setReminders((prev) =>
          prev.map((item) => (item.id === rem.id ? { ...item, dueDate: previousDate } : item))
        );
        showFriendlyError(err, 'Unable to reschedule reminder.');
      }
    },
    [authUser, settings.timezone, pushToast, showToast, showFriendlyError]
  );

  // Optimistic completion with Undo (reopens the reminder)
  const handleCompleteReminder = useCallback(
    async (rem: Reminder) => {
      if (!authUser) return;
      const snapshot = rem;
      setReminders((prev) =>
        prev.map((item) => (item.id === rem.id ? { ...item, status: 'completed' } : item))
      );

      try {
        const { nextOccurrenceDate } = await completeReminderAndHandleRecurrence(
          authUser.uid,
          rem,
          payments,
          settings.timezone
        );
        const msg = nextOccurrenceDate
          ? `Completed "${rem.title}". Next occurrence scheduled for ${nextOccurrenceDate}.`
          : `Marked "${rem.title}" completed.`;

        pushToast(msg, {
          tone: 'success',
          undoLabel: 'Undo',
          onUndo: async () => {
            await reopenReminder(authUser.uid, { ...snapshot, status: 'completed' });
            showToast(`Reopened "${snapshot.title}".`, 'info');
          },
        });
      } catch (err) {
        setReminders((prev) => prev.map((item) => (item.id === rem.id ? snapshot : item)));
        showFriendlyError(err, 'Unable to complete reminder.');
      }
    },
    [authUser, payments, settings.timezone, pushToast, showToast, showFriendlyError]
  );

  const handleReopenReminder = useCallback(
    async (rem: Reminder) => {
      if (!authUser) return;
      try {
        await reopenReminder(authUser.uid, rem);
        showToast(`"${rem.title}" moved back to pending.`, 'info');
      } catch (err) {
        showFriendlyError(err, 'Unable to reopen reminder.');
      }
    },
    [authUser, showToast, showFriendlyError]
  );

  // Optimistic delete with Undo (re-creates the reminder cleanly)
  const handleDeleteReminder = useCallback(
    async (rem: Reminder) => {
      if (!authUser) return;
      const snapshot = rem;
      setReminders((prev) => prev.filter((item) => item.id !== rem.id));
      if (selectedReminderId === rem.id) {
        setSelectedReminderId(null);
      }

      try {
        await deleteReminderById(authUser.uid, rem.id);
        pushToast(`Deleted "${snapshot.title}".`, {
          tone: 'info',
          undoLabel: 'Undo',
          onUndo: async () => {
            await createReminder(
              authUser.uid,
              reminderToInput(snapshot, settings.timezone),
              settings.timezone
            );
            showToast(`Restored "${snapshot.title}".`, 'success');
          },
        });
      } catch (err) {
        setReminders((prev) => [...prev, snapshot]);
        showFriendlyError(err, 'Unable to delete reminder.');
      }
    },
    [authUser, selectedReminderId, settings.timezone, pushToast, showToast, showFriendlyError]
  );

  const handlePostponeReminder = useCallback(
    async (rem: Reminder, days: number) => {
      if (!authUser) return;
      try {
        const nextDate = await postponeReminder(authUser.uid, rem, days);
        pushToast(`Postponed "${rem.title}" to ${nextDate}.`, {
          tone: 'info',
          undoLabel: 'Undo',
          onUndo: async () => {
            await updateReminderDetails(
              authUser.uid,
              rem.id,
              { ...reminderToInput(rem, settings.timezone), dueDate: rem.dueDate },
              { ...rem, dueDate: nextDate },
              settings.timezone
            );
            showToast(`Restored "${rem.title}" to ${rem.dueDate}.`, 'info');
          },
        });
      } catch (err) {
        showFriendlyError(err, 'Unable to postpone reminder.');
      }
    },
    [authUser, settings.timezone, pushToast, showToast, showFriendlyError]
  );

  const handleSnoozeReminder = useCallback(
    async (rem: Reminder, hours: number) => {
      if (!authUser) return;
      try {
        const until = new Date(Date.now() + hours * 3600_000).toISOString();
        await snoozeReminder(authUser.uid, rem.id, until);
        showToast(`Snoozed "${rem.title}" for ${hours} hours.`, 'info');
      } catch (err) {
        showFriendlyError(err, 'Unable to snooze reminder.');
      }
    },
    [authUser, showToast, showFriendlyError]
  );

  const handleConnectCalendar = useCallback(async (): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    setConnectingCalendar(true);
    try {
      const res = await connectGoogleCalendarWithPopup(authUser);
      if (res.connected) {
        setBannerDismissed(false);
        void syncAllRemindersToCalendar(reminders, settings, { onlyPendingOrFailed: true });
      }
      showToast(res.message, res.connected ? 'success' : 'warning');
      return res.message;
    } finally {
      setConnectingCalendar(false);
    }
  }, [authUser, reminders, settings, showToast]);

  const handleSyncAllCalendar = useCallback(async (): Promise<string> => {
    const res = await syncAllRemindersToCalendar(reminders, settings);
    const msg =
      res.queued > 0
        ? `Synced ${res.queued} reminder${res.queued === 1 ? '' : 's'} with Google Calendar.`
        : 'All eligible reminders are already up to date.';
    showToast(msg, 'success');
    return msg;
  }, [reminders, settings, showToast]);

  const handleResyncAllCalendar = async (options?: {
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    const res = await resyncAllRemindersWithCalendar(authUser.uid, reminders, settings, options);
    showToast(res.message, 'info');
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
    showToast(res.message, res.ok ? 'success' : 'warning');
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
    showToast(msg, 'info');
    return msg;
  };

  const handleRemoveAllCalendarEvents = async (): Promise<string> => {
    if (!authUser) return 'Please sign in first.';
    const res = await removeAllMyReminderCalendarEvents(authUser.uid, reminders, settings);
    showToast(res.message, 'info');
    return res.message;
  };

  const handleSignOut = useCallback(async () => {
    resetCalendarSyncOnSignOut();
    await signOut(auth);
  }, []);

  const overdueCount = useMemo(
    () => reminders.filter((r) => r.status === 'pending' && diffCalendarDays(todayIso, r.dueDate) < 0).length,
    [reminders, todayIso]
  );

  const unreadNotificationsCount = useMemo(
    () => notificationLogs.filter((n) => !n.read).length,
    [notificationLogs]
  );

  const activeCategoryCount = useMemo(() => {
    const set = new Set<string>(reminders.map((r) => r.category));
    customCategories.forEach((c) => set.add(c.name));
    return Math.max(5, set.size);
  }, [reminders, customCategories]);

  const toggleQuickTheme = useCallback(() => {
    if (!authUser) return;
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    void updateUserSettingsData(authUser.uid, { theme: nextTheme }).catch((err) =>
      showFriendlyError(err, 'Unable to save theme preference.')
    );
  }, [authUser, settings.theme, showFriendlyError]);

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
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center">
        <div className="surface-card px-6 py-4 flex items-center gap-3 text-sm font-medium text-[var(--text-secondary)]">
          <div className="flex items-end gap-[3px] h-4" aria-hidden="true">
            <span className="w-[3.5px] h-2.5 rounded-full bg-[var(--accent-primary)]" />
            <span className="w-[3.5px] h-4 rounded-full bg-[var(--accent-sky)]" />
            <span className="w-[3.5px] h-3 rounded-full bg-[var(--accent-primary)] opacity-70" />
          </div>
          <span>Loading MyReminder...</span>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <AuthGate initialError={redirectAuthError} />;
  }

  return (
    <>
      <AppShell
        activePage={activePage}
        profile={profile}
        userEmail={authUser.email}
        overdueCount={overdueCount}
        unreadNotificationsCount={unreadNotificationsCount}
        categoryCount={activeCategoryCount}
        globalSyncStatus={globalSyncStatus}
        theme={settings.theme}
        showReconnectBanner={showReconnectBanner}
        showConnectBanner={showConnectBanner}
        pendingSyncCount={calendarState.pendingCount}
        connectingCalendar={connectingCalendar}
        toasts={toasts}
        onDismissToast={dismissToast}
        onNavigate={(page) => navigate(page)}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onAddReminder={() => openQuickAdd(todayIso)}
        onConnectCalendar={() => void handleConnectCalendar()}
        onDismissConnectBanner={() => setBannerDismissed(true)}
        onToggleTheme={toggleQuickTheme}
        onSignOut={handleSignOut}
      >
        <ErrorBoundary key={activePage} section={activePage} inline>
          {activePage === 'dashboard' && (
            <DashboardPage
              firstName={firstName}
              reminders={reminders}
              customCategories={customCategories}
              settings={settings}
              todayIso={todayIso}
              loading={!remindersLoaded}
              onNavigate={navigate}
              onSelectReminder={(rem) => setSelectedReminderId(rem.id)}
              onRescheduleReminder={handleRescheduleReminder}
              onComplete={handleCompleteReminder}
              onPostpone={handlePostponeReminder}
              onSnooze={handleSnoozeReminder}
              onCreateFromAssistant={async (input) => {
                await handleSaveReminder(input, undefined, { stayOnPage: true });
              }}
              onOpenQuickAdd={openQuickAdd}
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
              onSave={(input, existingId) => handleSaveReminder(input, existingId)}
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
              onEdit={(rem) => setSelectedReminderId(rem.id)}
              onDelete={handleDeleteReminder}
              onPostpone={handlePostponeReminder}
              onSnooze={handleSnoozeReminder}
            />
          )}

          {(activePage === 'calendar' || activePage === 'weekly') && (
            <CalendarPage
              mode={activePage === 'calendar' ? 'monthly' : 'weekly'}
              reminders={reminders}
              customCategories={customCategories}
              settings={settings}
              todayIso={todayIso}
              initialSelectedDate={calendarFocusDate}
              loading={!remindersLoaded}
              onAddOnDate={(iso) => openQuickAdd(iso)}
              onSelectReminder={(rem) => setSelectedReminderId(rem.id)}
              onRescheduleReminder={handleRescheduleReminder}
              onViewAll={() => navigate('all-reminders')}
            />
          )}

          {activePage === 'payments' && (
            <PaymentsPage
              payments={payments}
              settings={settings}
              todayIso={todayIso}
              onCreatePayment={async (input) => {
                await createPaymentRecord(authUser.uid, input);
                showToast('Payment recorded.', 'success');
              }}
              onUpdatePayment={async (id, input) => {
                await updatePaymentRecord(authUser.uid, id, input);
                showToast('Payment updated.', 'success');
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
                    : `Marked "${pay.title}" as pending.`,
                  'success'
                );
              }}
              onDeletePayment={async (id) => {
                await deletePaymentRecordById(authUser.uid, id);
                showToast('Payment record deleted.', 'info');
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
                showToast('All notifications marked read.', 'success');
              }}
              onSnoozeLog={async (logId, hours) => {
                const until = new Date(Date.now() + hours * 3600_000).toISOString();
                await snoozeNotificationLog(authUser.uid, logId, until);
                showToast('Notification snoozed.', 'info');
              }}
              onRetryLog={async (log) => {
                const res = await retryNotificationLog(authUser.uid, log);
                showToast(res.detail, 'info');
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
              onSignOut={handleSignOut}
            />
          )}
        </ErrorBoundary>
      </AppShell>

      <CommandPalette
        open={commandPaletteOpen}
        reminders={reminders}
        dateFormat={settings.dateFormat}
        theme={settings.theme}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectReminder={(rem) => setSelectedReminderId(rem.id)}
        onNavigate={(page) => navigate(page)}
        onAddReminder={() => openQuickAdd(todayIso)}
        onToggleTheme={toggleQuickTheme}
        onSyncCalendar={() => void handleSyncAllCalendar()}
      />

      <EventDrawer
        reminder={selectedReminder}
        todayIso={todayIso}
        settings={settings}
        customCategories={customCategories}
        onClose={() => setSelectedReminderId(null)}
        onSave={async (input, existingId) => {
          await handleSaveReminder(input, existingId, { stayOnPage: true });
        }}
        onComplete={handleCompleteReminder}
        onReopen={handleReopenReminder}
        onPostpone={handlePostponeReminder}
        onSnooze={handleSnoozeReminder}
        onDelete={handleDeleteReminder}
        onOpenFullEditor={(rem) => {
          setEditingReminder(rem);
          setActivePage('add-reminder');
        }}
      />

      <QuickAddModal
        open={quickAddOpen}
        initialDate={quickAddDate}
        todayIso={todayIso}
        settings={settings}
        onClose={() => setQuickAddOpen(false)}
        onQuickSave={async (input) => {
          await handleSaveReminder(input, undefined, { stayOnPage: true });
        }}
        onOpenFullForm={() => navigate('add-reminder', { prefillDate: quickAddDate })}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MyReminderWorkspace />
    </ErrorBoundary>
  );
}
