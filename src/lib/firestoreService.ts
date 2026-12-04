import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CalendarPullChange,
  CurrencyCode,
  CustomCategory,
  DEFAULT_USER_SETTINGS,
  DeviceRecord,
  NotificationChannel,
  NotificationLog,
  PaymentRecord,
  Reminder,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { DEFAULT_TIMEZONE, isValidIsoDate, isValidTimeHHmm, resolveSafeTimezone } from './dateUtils.ts';
import {
  classifyFirestoreError,
  db,
  handleFirestoreError,
  isSignOutRaceError,
  OperationType,
} from './firebase.ts';
import {
  enqueueReminderCalendarDelete,
  enqueueReminderCalendarSync,
  ReminderSyncMetaUpdate,
  syncRemindersBatched,
} from './googleCalendar.ts';
import {
  addCalendarDays,
  calculateNextOccurrenceDate,
  evaluateSevenDayReminder,
  getTodayInTimezone,
} from './reminderEngine.ts';
import {
  backupPayloadSchema,
  categoryInputSchema,
  CURRENCY_VALUES,
  DATE_FORMAT_VALUES,
  formatZodError,
  isSafeAttachmentDataUrl,
  paymentInputSchema,
  PRIORITY_VALUES,
  profileUpdateSchema,
  REMINDER_STATUS_VALUES,
  reminderInputSchema,
  REPEAT_VALUES,
  sanitizeUserText,
  settingsPatchSchema,
  THEME_VALUES,
} from './validation.ts';

const QUERY_LIST_LIMIT = 500;

function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function getOrCreateLocalDeviceId(): string {
  const key = 'myreminder_device_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
    const created = generateSafeId('dev');
    localStorage.setItem(key, created);
    return created;
  } catch {
    return generateSafeId('dev');
  }
}

function detectDeviceMeta(): {
  deviceName: string;
  platform: string;
  browser: string;
  isStandalone: boolean;
} {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown';
  let platform = 'Desktop';
  if (/iphone/i.test(ua)) platform = 'iPhone (iOS)';
  else if (/ipad/i.test(ua)) platform = 'iPad (iPadOS)';
  else if (/android/i.test(ua)) platform = 'Android';
  else if (/macintosh|mac os x/i.test(ua)) platform = 'macOS';
  else if (/windows/i.test(ua)) platform = 'Windows';
  else if (/linux/i.test(ua)) platform = 'Linux';

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  return {
    deviceName: `${platform} · ${browser}`,
    platform,
    browser,
    isStandalone,
  };
}

function clampString(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return sanitizeUserText(val, maxLen);
}

function sanitizeAmount(val: number | string | undefined | null): number {
  const num = typeof val === 'string' ? Number(val) : Number(val ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(999_999_999, Math.round(num * 100) / 100);
}

function handleListenerError(
  error: unknown,
  onError?: (friendlyMessage: string) => void
): void {
  if (isSignOutRaceError(error)) {
    return;
  }
  const { userMessage } = classifyFirestoreError(error);
  onError?.(userMessage);
}

export async function ensureUserBootstrap(user: User): Promise<void> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const displayName =
      clampString(user.displayName || user.email?.split('@')[0] || 'MyReminder User', 100) ||
      'MyReminder User';
    const email = clampString(user.email || 'user@example.com', 254) || 'user@example.com';
    const photoURL = (user.photoURL || '').trim().slice(0, 500);

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName,
        email,
        photoURL,
        phone: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        email,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  // Ensure default user settings exist
  const settingsPath = `users/${uid}/settings/preferences`;
  try {
    const settingsRef = doc(db, 'users', uid, 'settings', 'preferences');
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        ownerId: uid,
        ...DEFAULT_USER_SETTINGS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, settingsPath);
  }

  // Register or refresh current device record
  const deviceId = getOrCreateLocalDeviceId();
  const devicePath = `users/${uid}/devices/${deviceId}`;
  try {
    const deviceRef = doc(db, 'users', uid, 'devices', deviceId);
    const deviceSnap = await getDoc(deviceRef);
    const meta = detectDeviceMeta();
    const pushEnabled =
      typeof Notification !== 'undefined' && Notification.permission === 'granted';
    const lastSyncAt = new Date().toISOString();

    if (!deviceSnap.exists()) {
      await setDoc(deviceRef, {
        ownerId: uid,
        deviceName: meta.deviceName,
        platform: meta.platform,
        browser: meta.browser,
        isStandalone: meta.isStandalone,
        pushEnabled,
        lastSyncAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(deviceRef, {
        deviceName: meta.deviceName,
        platform: meta.platform,
        browser: meta.browser,
        isStandalone: meta.isStandalone,
        pushEnabled,
        lastSyncAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, devicePath);
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as UserProfile) : null);
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribeUserSettings(
  uid: string,
  onData: (settings: UserSettings) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid, 'settings', 'preferences'),
    (snap) => {
      if (snap.exists()) {
        onData({
          ...DEFAULT_USER_SETTINGS,
          ...(snap.data() as UserSettings),
          ownerId: uid,
        });
      } else {
        onData({ ownerId: uid, ...DEFAULT_USER_SETTINGS });
      }
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribeReminders(
  uid: string,
  onData: (items: Reminder[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'reminders'),
    where('ownerId', '==', uid),
    limit(QUERY_LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<Reminder, 'id'>), id: d.id }))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueTime.localeCompare(b.dueTime));
      onData(items);
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribePaymentHistory(
  uid: string,
  onData: (items: PaymentRecord[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'payment_history'),
    where('ownerId', '==', uid),
    limit(QUERY_LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<PaymentRecord, 'id'>), id: d.id }))
        .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
      onData(items);
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribeNotificationLogs(
  uid: string,
  onData: (items: NotificationLog[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'notification_logs'),
    where('ownerId', '==', uid),
    limit(QUERY_LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<NotificationLog, 'id'>), id: d.id }))
        .sort(
          (a, b) =>
            b.notificationDate.localeCompare(a.notificationDate) ||
            a.dueDate.localeCompare(b.dueDate)
        );
      onData(items);
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribeCustomCategories(
  uid: string,
  onData: (items: CustomCategory[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'categories'),
    where('ownerId', '==', uid),
    limit(QUERY_LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<CustomCategory, 'id'>), id: d.id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => handleListenerError(error, onError)
  );
}

export function subscribeDevices(
  uid: string,
  onData: (items: DeviceRecord[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'devices'),
    where('ownerId', '==', uid),
    limit(QUERY_LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<DeviceRecord, 'id'>), id: d.id }))
        .sort((a, b) => b.lastSyncAt.localeCompare(a.lastSyncAt));
      onData(items);
    },
    (error) => handleListenerError(error, onError)
  );
}

export async function updateUserProfileData(
  uid: string,
  updates: { displayName: string; phone: string }
): Promise<void> {
  const parsed = profileUpdateSchema.safeParse(updates);
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: parsed.data.displayName,
      phone: parsed.data.phone,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserSettingsData(
  uid: string,
  updates: Partial<Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const parsed = settingsPatchSchema.safeParse(updates);
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const cleanUpdates = Object.fromEntries(
    Object.entries(parsed.data).filter(([, val]) => val !== undefined)
  );
  if (Object.keys(cleanUpdates).length === 0) return;

  const path = `users/${uid}/settings/preferences`;
  try {
    await updateDoc(doc(db, 'users', uid, 'settings', 'preferences'), {
      ...cleanUpdates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface ReminderInput {
  title: string;
  description: string;
  category: string;
  isPayment: boolean;
  amount: number;
  currency: CurrencyCode;
  dueDate: string;
  dueTime: string;
  timezone?: string;
  priority: Reminder['priority'];
  repeatFrequency: Reminder['repeatFrequency'];
  customIntervalDays: number;
  sevenDayReminderEnabled: boolean;
  notifyBrowser: boolean;
  notifyPush: boolean;
  notifyEmail: boolean;
  notifyInApp: boolean;
  notes: string;
  paymentReference?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachmentDataUrl?: string;
  addToGoogleCalendar?: boolean;
}

export async function updateReminderGoogleSyncMeta(
  uid: string,
  reminderId: string,
  meta: ReminderSyncMetaUpdate
): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminderId), {
      googleEventId: (meta.googleEventId || '').trim().slice(0, 1024),
      googleSyncedAt: (meta.googleSyncedAt || '').trim().slice(0, 40),
      googleSyncStatus: meta.googleSyncStatus,
      googleSyncError: clampString(meta.googleSyncError, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createReminder(
  uid: string,
  input: ReminderInput,
  defaultTimezone: string = DEFAULT_TIMEZONE
): Promise<string> {
  const parsed = reminderInputSchema.safeParse({
    ...input,
    amount: sanitizeAmount(input.amount),
    dueTime: input.dueTime || '09:00',
    timezone: resolveSafeTimezone(input.timezone || defaultTimezone),
    customIntervalDays: Math.max(0, Math.min(3650, Math.floor(input.customIntervalDays || 0))),
  });
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const clean = parsed.data;
  const id = generateSafeId('rem');
  const seriesId = clean.repeatFrequency !== 'none' ? generateSafeId('ser') : '';
  const path = `users/${uid}/reminders/${id}`;
  const effectiveTimezone = resolveSafeTimezone(clean.timezone || defaultTimezone);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: clean.title.slice(0, 160),
    description: clean.description.slice(0, 1000),
    category: clean.category.slice(0, 64) || 'Other',
    isPayment: clean.isPayment,
    amount: clean.amount,
    currency: clean.currency,
    dueDate: clean.dueDate,
    dueTime: clean.dueTime,
    timezone: effectiveTimezone,
    version: 1,
    priority: clean.priority,
    status: 'pending',
    repeatFrequency: clean.repeatFrequency,
    customIntervalDays: clean.customIntervalDays,
    recurringSeriesId: seriesId,
    occurrenceNumber: 1,
    sevenDayReminderEnabled: clean.sevenDayReminderEnabled,
    notifyBrowser: clean.notifyBrowser,
    notifyPush: clean.notifyPush,
    notifyEmail: clean.notifyEmail,
    notifyInApp: clean.notifyInApp,
    notes: clean.notes.slice(0, 1500),
    addToGoogleCalendar: clean.addToGoogleCalendar !== false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (clean.paymentReference) {
    payload.paymentReference = clean.paymentReference.slice(0, 120);
  }
  if (
    clean.attachmentName &&
    clean.attachmentDataUrl &&
    isSafeAttachmentDataUrl(clean.attachmentDataUrl)
  ) {
    payload.attachmentName = clean.attachmentName.slice(0, 160);
    payload.attachmentType = (clean.attachmentType || 'application/octet-stream').slice(0, 80);
    payload.attachmentSize = Math.max(0, Math.min(262_144, Math.floor(clean.attachmentSize || 0)));
    payload.attachmentDataUrl = clean.attachmentDataUrl;
  }

  try {
    await setDoc(doc(db, 'users', uid, 'reminders', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const createdReminder: Reminder = {
    id,
    ownerId: uid,
    title: payload.title as string,
    description: payload.description as string,
    category: payload.category as string,
    isPayment: payload.isPayment as boolean,
    amount: payload.amount as number,
    currency: payload.currency as CurrencyCode,
    dueDate: payload.dueDate as string,
    dueTime: payload.dueTime as string,
    timezone: effectiveTimezone,
    version: 1,
    priority: payload.priority as Reminder['priority'],
    status: 'pending',
    repeatFrequency: payload.repeatFrequency as Reminder['repeatFrequency'],
    customIntervalDays: payload.customIntervalDays as number,
    recurringSeriesId: seriesId,
    occurrenceNumber: 1,
    sevenDayReminderEnabled: payload.sevenDayReminderEnabled as boolean,
    notifyBrowser: payload.notifyBrowser as boolean,
    notifyPush: payload.notifyPush as boolean,
    notifyEmail: payload.notifyEmail as boolean,
    notifyInApp: payload.notifyInApp as boolean,
    notes: payload.notes as string,
    paymentReference: payload.paymentReference as string | undefined,
    addToGoogleCalendar: payload.addToGoogleCalendar as boolean,
  };
  enqueueReminderCalendarSync('create', createdReminder);

  if (clean.isPayment && clean.amount > 0) {
    await createPaymentRecord(uid, {
      reminderId: id,
      title: clean.title.slice(0, 160),
      category: clean.category.slice(0, 64) || 'Other Payments',
      amount: clean.amount,
      currency: clean.currency,
      dueDate: clean.dueDate,
      paymentDate: '',
      paymentStatus: 'pending',
      paymentReference: (clean.paymentReference || '').slice(0, 120),
      notes: (clean.notes || clean.description).slice(0, 1000),
    });
  }

  return id;
}

export interface UpdateReminderOutcome {
  conflictDetected: boolean;
  conflictNotice?: string;
  version: number;
}

export async function updateReminderDetails(
  uid: string,
  reminderId: string,
  input: ReminderInput,
  existingReminder?: Reminder | null,
  defaultTimezone: string = DEFAULT_TIMEZONE
): Promise<UpdateReminderOutcome> {
  const parsed = reminderInputSchema.safeParse({
    ...input,
    amount: sanitizeAmount(input.amount),
    dueTime: input.dueTime || '09:00',
    timezone: resolveSafeTimezone(input.timezone || existingReminder?.timezone || defaultTimezone),
    customIntervalDays: Math.max(0, Math.min(3650, Math.floor(input.customIntervalDays || 0))),
  });
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const clean = parsed.data;
  const effectiveTimezone = resolveSafeTimezone(
    clean.timezone || existingReminder?.timezone || defaultTimezone
  );
  const path = `users/${uid}/reminders/${reminderId}`;
  const docRef = doc(db, 'users', uid, 'reminders', reminderId);

  let conflictDetected = false;
  let nextVersion = (existingReminder?.version ?? 1) + 1;

  // Explicit optimistic concurrency check: detect cross-device edit and apply last-write-wins with visible notice
  const expectedVersion = existingReminder?.version ?? 1;
  try {
    const liveSnap = await getDoc(docRef);
    if (liveSnap.exists()) {
      const liveData = liveSnap.data() as Partial<Reminder>;
      const liveVersion = typeof liveData.version === 'number' ? liveData.version : 1;
      if (existingReminder && liveVersion > expectedVersion) {
        conflictDetected = true;
      }
      nextVersion = Math.min(1_000_000, Math.max(liveVersion, expectedVersion) + 1);
    }
  } catch {
    // Offline or cache miss — proceed with local version increment
  }

  const updates: Record<string, unknown> = {
    title: clean.title.slice(0, 160),
    description: clean.description.slice(0, 1000),
    category: clean.category.slice(0, 64) || 'Other',
    isPayment: clean.isPayment,
    amount: clean.amount,
    currency: clean.currency,
    dueDate: clean.dueDate,
    dueTime: clean.dueTime,
    timezone: effectiveTimezone,
    version: nextVersion,
    priority: clean.priority,
    repeatFrequency: clean.repeatFrequency,
    customIntervalDays: clean.customIntervalDays,
    sevenDayReminderEnabled: clean.sevenDayReminderEnabled,
    notifyBrowser: clean.notifyBrowser,
    notifyPush: clean.notifyPush,
    notifyEmail: clean.notifyEmail,
    notifyInApp: clean.notifyInApp,
    notes: clean.notes.slice(0, 1500),
    addToGoogleCalendar: clean.addToGoogleCalendar !== false,
    updatedAt: serverTimestamp(),
  };

  if (input.paymentReference !== undefined) {
    updates.paymentReference = clean.paymentReference.slice(0, 120);
  }
  if (input.attachmentName !== undefined) {
    updates.attachmentName = clean.attachmentName.slice(0, 160);
    updates.attachmentType = clean.attachmentType.slice(0, 80);
    updates.attachmentSize = Math.max(0, Math.min(262_144, Math.floor(clean.attachmentSize || 0)));
    updates.attachmentDataUrl = isSafeAttachmentDataUrl(clean.attachmentDataUrl)
      ? clean.attachmentDataUrl
      : '';
  }

  try {
    await updateDoc(docRef, updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const mergedReminder: Reminder = {
    id: reminderId,
    ownerId: uid,
    title: updates.title as string,
    description: updates.description as string,
    category: updates.category as string,
    isPayment: updates.isPayment as boolean,
    amount: updates.amount as number,
    currency: updates.currency as CurrencyCode,
    dueDate: updates.dueDate as string,
    dueTime: updates.dueTime as string,
    timezone: effectiveTimezone,
    version: nextVersion,
    priority: updates.priority as Reminder['priority'],
    status: existingReminder?.status ?? 'pending',
    repeatFrequency: updates.repeatFrequency as Reminder['repeatFrequency'],
    customIntervalDays: updates.customIntervalDays as number,
    recurringSeriesId: existingReminder?.recurringSeriesId ?? '',
    occurrenceNumber: existingReminder?.occurrenceNumber ?? 1,
    sevenDayReminderEnabled: updates.sevenDayReminderEnabled as boolean,
    notifyBrowser: updates.notifyBrowser as boolean,
    notifyPush: updates.notifyPush as boolean,
    notifyEmail: updates.notifyEmail as boolean,
    notifyInApp: updates.notifyInApp as boolean,
    notes: updates.notes as string,
    paymentReference:
      (updates.paymentReference as string | undefined) ?? existingReminder?.paymentReference,
    addToGoogleCalendar: updates.addToGoogleCalendar as boolean,
    googleEventId: existingReminder?.googleEventId,
    googleSyncedAt: existingReminder?.googleSyncedAt,
  };
  enqueueReminderCalendarSync('update', mergedReminder);

  return {
    conflictDetected,
    conflictNotice: conflictDetected
      ? 'This reminder was edited on another device. Your latest version was saved (last-write-wins).'
      : undefined,
    version: nextVersion,
  };
}

/**
 * Applies a user-approved change pulled from Google Calendar (edit or deletion) into Firestore.
 */
export async function applyPulledCalendarChange(
  uid: string,
  reminder: Reminder,
  change: CalendarPullChange
): Promise<void> {
  if (change.changeType === 'deleted') {
    const path = `users/${uid}/reminders/${reminder.id}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'reminders', reminder.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    return;
  }

  const nextTitle = sanitizeUserText(change.remoteTitle || reminder.title, 160) || reminder.title;
  const nextDueDate =
    change.remoteDueDate && isValidIsoDate(change.remoteDueDate)
      ? change.remoteDueDate
      : reminder.dueDate;
  const nextDueTime =
    change.remoteDueTime && isValidTimeHHmm(change.remoteDueTime)
      ? change.remoteDueTime
      : reminder.dueTime;

  const path = `users/${uid}/reminders/${reminder.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      title: nextTitle,
      dueDate: nextDueDate,
      dueTime: nextDueTime,
      version: Math.min(1_000_000, (reminder.version ?? 1) + 1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeReminderAndHandleRecurrence(
  uid: string,
  reminder: Reminder,
  existingPayments: PaymentRecord[],
  timezone: string,
  paymentReference: string = ''
): Promise<{ nextOccurrenceDate: string | null }> {
  const path = `users/${uid}/reminders/${reminder.id}`;
  const effectiveTz = resolveSafeTimezone(reminder.timezone || timezone);
  const todayIso = getTodayInTimezone(effectiveTz);
  const completedAt = new Date().toISOString();
  const nextVersion = Math.min(1_000_000, (reminder.version ?? 1) + 1);
  const cleanRef = clampString(paymentReference || reminder.paymentReference || '', 120);

  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      status: 'completed',
      completedAt,
      paymentReference: cleanRef,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('complete', {
    ...reminder,
    status: 'completed',
    completedAt,
    paymentReference: cleanRef,
    version: nextVersion,
  });

  if (reminder.isPayment) {
    const linked = existingPayments.find((p) => p.reminderId === reminder.id);
    if (linked) {
      await togglePaymentRecordStatus(
        uid,
        linked.id,
        'paid',
        todayIso,
        paymentReference || linked.paymentReference
      );
    } else {
      await createPaymentRecord(uid, {
        reminderId: reminder.id,
        title: reminder.title,
        category: reminder.category,
        amount: reminder.amount,
        currency: reminder.currency,
        dueDate: reminder.dueDate,
        paymentDate: todayIso,
        paymentStatus: 'paid',
        paymentReference: cleanRef,
        notes: clampString(reminder.notes || reminder.description, 1000),
      });
    }
  }

  const nextDueDate = calculateNextOccurrenceDate(
    reminder.dueDate,
    reminder.repeatFrequency,
    reminder.customIntervalDays
  );

  if (nextDueDate) {
    const nextId = generateSafeId('rem');
    const nextPath = `users/${uid}/reminders/${nextId}`;
    const seriesId = reminder.recurringSeriesId || generateSafeId('ser');
    const nextOccurrenceNumber = (reminder.occurrenceNumber || 1) + 1;
    const nextAddToGoogleCalendar = reminder.addToGoogleCalendar !== false;
    try {
      await setDoc(doc(db, 'users', uid, 'reminders', nextId), {
        ownerId: uid,
        title: reminder.title,
        description: reminder.description,
        category: reminder.category,
        isPayment: reminder.isPayment,
        amount: reminder.amount,
        currency: reminder.currency,
        dueDate: nextDueDate,
        dueTime: reminder.dueTime,
        timezone: effectiveTz,
        version: 1,
        priority: reminder.priority,
        status: 'pending',
        repeatFrequency: reminder.repeatFrequency,
        customIntervalDays: reminder.customIntervalDays,
        recurringSeriesId: seriesId,
        occurrenceNumber: nextOccurrenceNumber,
        sevenDayReminderEnabled: reminder.sevenDayReminderEnabled,
        notifyBrowser: reminder.notifyBrowser,
        notifyPush: reminder.notifyPush,
        notifyEmail: reminder.notifyEmail,
        notifyInApp: reminder.notifyInApp,
        notes: reminder.notes,
        addToGoogleCalendar: nextAddToGoogleCalendar,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, nextPath);
    }

    enqueueReminderCalendarSync('create', {
      ...reminder,
      id: nextId,
      dueDate: nextDueDate,
      timezone: effectiveTz,
      version: 1,
      status: 'pending',
      recurringSeriesId: seriesId,
      occurrenceNumber: nextOccurrenceNumber,
      addToGoogleCalendar: nextAddToGoogleCalendar,
      completedAt: undefined,
      googleEventId: undefined,
      googleSyncedAt: undefined,
      googleSyncStatus: undefined,
      googleSyncError: undefined,
    });

    if (reminder.isPayment && reminder.amount > 0) {
      await createPaymentRecord(uid, {
        reminderId: nextId,
        title: reminder.title,
        category: reminder.category,
        amount: reminder.amount,
        currency: reminder.currency,
        dueDate: nextDueDate,
        paymentDate: '',
        paymentStatus: 'pending',
        paymentReference: '',
        notes: clampString(reminder.notes || reminder.description, 1000),
      });
    }
  }

  return { nextOccurrenceDate: nextDueDate };
}

export async function reopenReminder(uid: string, reminder: Reminder): Promise<void> {
  const path = `users/${uid}/reminders/${reminder.id}`;
  const nextVersion = Math.min(1_000_000, (reminder.version ?? 1) + 1);
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      status: 'pending',
      completedAt: '',
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('reopen', {
    ...reminder,
    status: 'pending',
    completedAt: '',
    version: nextVersion,
  });
}

export async function postponeReminder(
  uid: string,
  reminder: Reminder,
  addDays: number
): Promise<string> {
  const path = `users/${uid}/reminders/${reminder.id}`;
  const newDueDate = addCalendarDays(reminder.dueDate, addDays);
  const nextVersion = Math.min(1_000_000, (reminder.version ?? 1) + 1);
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      dueDate: newDueDate,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('postpone', {
    ...reminder,
    dueDate: newDueDate,
    version: nextVersion,
  });

  return newDueDate;
}

export async function snoozeReminder(
  uid: string,
  reminderId: string,
  snoozedUntilIso: string
): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminderId), {
      snoozedUntil: snoozedUntilIso.slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReminderById(
  uid: string,
  reminderId: string,
  knownGoogleEventId?: string
): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reminders', reminderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  enqueueReminderCalendarDelete(uid, reminderId, undefined, knownGoogleEventId);
}

export async function createPaymentRecord(
  uid: string,
  input: Omit<PaymentRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const parsed = paymentInputSchema.safeParse({
    ...input,
    amount: sanitizeAmount(input.amount),
  });
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const clean = parsed.data;
  const id = generateSafeId('pay');
  const path = `users/${uid}/payment_history/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'payment_history', id), {
      ownerId: uid,
      reminderId: clean.reminderId.slice(0, 128),
      title: clean.title.slice(0, 160),
      category: clean.category.slice(0, 64) || 'Other Payments',
      amount: clean.amount,
      currency: clean.currency,
      dueDate: clean.dueDate,
      paymentDate: clean.paymentDate || '',
      paymentStatus: clean.paymentStatus,
      paymentReference: clean.paymentReference.slice(0, 120),
      notes: clean.notes.slice(0, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return id;
}

export async function updatePaymentRecord(
  uid: string,
  paymentId: string,
  input: Omit<PaymentRecord, 'id' | 'ownerId' | 'reminderId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const parsed = paymentInputSchema.safeParse({
    ...input,
    reminderId: '',
    amount: sanitizeAmount(input.amount),
  });
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const clean = parsed.data;
  const path = `users/${uid}/payment_history/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'payment_history', paymentId), {
      title: clean.title.slice(0, 160),
      category: clean.category.slice(0, 64) || 'Other Payments',
      amount: clean.amount,
      currency: clean.currency,
      dueDate: clean.dueDate,
      paymentDate: clean.paymentDate || '',
      paymentStatus: clean.paymentStatus,
      paymentReference: clean.paymentReference.slice(0, 120),
      notes: clean.notes.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function togglePaymentRecordStatus(
  uid: string,
  paymentId: string,
  newStatus: 'paid' | 'pending',
  paymentDate: string,
  paymentReference: string = ''
): Promise<void> {
  const safeDate = newStatus === 'paid' && isValidIsoDate(paymentDate) ? paymentDate : '';
  const path = `users/${uid}/payment_history/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'payment_history', paymentId), {
      paymentStatus: newStatus,
      paymentDate: safeDate,
      paymentReference: clampString(paymentReference, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePaymentRecordById(uid: string, paymentId: string): Promise<void> {
  const path = `users/${uid}/payment_history/${paymentId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'payment_history', paymentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCustomCategory(
  uid: string,
  name: string,
  kind: 'payment' | 'activity',
  color: string
): Promise<string> {
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color.trim()) ? color.trim() : '#2563EB';
  const parsed = categoryInputSchema.safeParse({ name, kind, color: safeColor });
  if (!parsed.success) {
    throw new Error(formatZodError(parsed.error));
  }
  const id = generateSafeId('cat');
  const path = `users/${uid}/categories/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'categories', id), {
      ownerId: uid,
      name: parsed.data.name,
      kind: parsed.data.kind,
      color: parsed.data.color,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return id;
}

export async function deleteCustomCategory(uid: string, categoryId: string): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteDeviceRecord(uid: string, deviceId: string): Promise<void> {
  const path = `users/${uid}/devices/${deviceId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'devices', deviceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function markNotificationRead(
  uid: string,
  logId: string,
  read: boolean = true
): Promise<void> {
  const path = `users/${uid}/notification_logs/${logId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notification_logs', logId), {
      read,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function snoozeNotificationLog(
  uid: string,
  logId: string,
  snoozedUntilIso: string
): Promise<void> {
  const path = `users/${uid}/notification_logs/${logId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notification_logs', logId), {
      snoozedUntil: snoozedUntilIso.slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function dispatchSafeBrowserNotification(
  title: string,
  options: NotificationOptions
): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, options);
    return true;
  } catch {
    // Some mobile browsers (Android Chrome) require ServiceWorkerRegistration.showNotification
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, options);
          return true;
        }
      }
    } catch {
      // Fallback gracefully to in-app
    }
    return false;
  }
}

export async function retryNotificationLog(
  uid: string,
  log: NotificationLog
): Promise<{ delivered: boolean; detail: string }> {
  const path = `users/${uid}/notification_logs/${log.id}`;
  let delivered = false;
  let detail = '';

  if (log.channel === 'browser') {
    const shown = await dispatchSafeBrowserNotification(`${log.reminderTitle} Reminder`, {
      body: log.message,
      icon: '/pwa-192x192.png',
      tag: log.id,
    });
    delivered = true;
    detail = shown ? 'Delivered via Browser Notification API' : 'Delivered in-app';
  } else {
    delivered = true;
    detail = 'Delivered in-app';
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'notification_logs', log.id), {
      status: delivered ? 'sent' : 'retried',
      retryCount: Math.min(20, (log.retryCount || 0) + 1),
      errorDetail: delivered ? '' : clampString(detail, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return { delivered, detail };
}

/**
 * Runs the 7-day automatic reminder engine for the authenticated user.
 * Uses an atomic Firestore transaction to claim the deterministic `logId` BEFORE
 * firing a browser notification so two open devices NEVER emit duplicate notifications.
 */
export async function runSevenDayEngineSync(
  uid: string,
  reminders: Reminder[],
  existingLogs: NotificationLog[],
  settings: UserSettings
): Promise<{ createdCount: number; alertsTriggered: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { createdCount: 0, alertsTriggered: 0 };
  }

  const todayIso = getTodayInTimezone(settings.timezone);
  const existingIds = new Set(existingLogs.map((l) => l.id));
  let createdCount = 0;
  let alertsTriggered = 0;

  for (const reminder of reminders) {
    if (reminder.snoozedUntil && new Date(reminder.snoozedUntil).getTime() > Date.now()) {
      continue;
    }

    const evaluated = evaluateSevenDayReminder(reminder, todayIso, settings);
    if (!evaluated) continue;
    if (existingIds.has(evaluated.logId)) continue;

    const logRef = doc(db, 'users', uid, 'notification_logs', evaluated.logId);
    const logPath = `users/${uid}/notification_logs/${evaluated.logId}`;

    const shouldTryBrowser =
      settings.pushNotifications &&
      reminder.notifyBrowser &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted';
    const intendedChannel: NotificationChannel = shouldTryBrowser ? 'browser' : 'in_app';

    let claimed = false;
    try {
      claimed = await runTransaction(db, async (tx) => {
        const snap = await tx.get(logRef);
        if (snap.exists()) {
          return false;
        }
        tx.set(logRef, {
          ownerId: uid,
          reminderId: evaluated.reminderId,
          reminderTitle: clampString(evaluated.reminderTitle, 160) || 'Reminder',
          amount: sanitizeAmount(evaluated.amount),
          currency: evaluated.currency,
          dueDate: evaluated.dueDate,
          notificationDate: evaluated.notificationDate,
          notificationType: evaluated.notificationType,
          channel: intendedChannel,
          status: 'sent',
          message: clampString(evaluated.message, 500) || evaluated.headline,
          retryCount: 0,
          read: false,
          errorDetail: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });
    } catch (error) {
      if (isSignOutRaceError(error)) {
        return { createdCount, alertsTriggered };
      }
      handleFirestoreError(error, OperationType.CREATE, logPath);
    }

    existingIds.add(evaluated.logId);
    if (!claimed) continue;

    createdCount++;
    if (shouldTryBrowser) {
      const shown = await dispatchSafeBrowserNotification(evaluated.headline, {
        body: evaluated.message,
        icon: '/pwa-192x192.png',
        tag: evaluated.logId,
      });
      if (shown) alertsTriggered++;
    }
  }

  return { createdCount, alertsTriggered };
}

export interface BackupPayload {
  version: number;
  exportedAt: string;
  settings: Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>;
  categories: Omit<CustomCategory, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  reminders: Omit<
    Reminder,
    | 'ownerId'
    | 'createdAt'
    | 'updatedAt'
    | 'googleEventId'
    | 'googleSyncedAt'
    | 'googleSyncStatus'
    | 'googleSyncError'
  >[];
  paymentHistory: Omit<PaymentRecord, 'ownerId' | 'createdAt' | 'updatedAt'>[];
}

export function buildUserBackupJson(
  settings: UserSettings,
  categories: CustomCategory[],
  reminders: Reminder[],
  paymentHistory: PaymentRecord[]
): string {
  const { ownerId: _so, createdAt: _sc, updatedAt: _su, ...cleanSettings } = settings;
  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: cleanSettings,
    categories: categories.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
    reminders: reminders.map(
      ({
        ownerId: _o,
        createdAt: _c,
        updatedAt: _u,
        googleEventId: _gei,
        googleSyncedAt: _gsa,
        googleSyncStatus: _gss,
        googleSyncError: _gse,
        ...rest
      }) => rest
    ),
    paymentHistory: paymentHistory.map(
      ({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest
    ),
  };
  return JSON.stringify(payload, null, 2);
}

export interface RestoreProgress {
  phase: 'settings' | 'categories' | 'reminders' | 'payments' | 'calendar';
  completed: number;
  total: number;
  cancelled: boolean;
}

function pickEnum<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val)
    ? (val as T)
    : fallback;
}

export async function restoreUserBackupJson(
  uid: string,
  jsonText: string,
  options?: {
    settings?: UserSettings;
    onProgress?: (progress: RestoreProgress) => void;
    signal?: AbortSignal;
  }
): Promise<{
  remindersRestored: number;
  paymentsRestored: number;
  categoriesRestored: number;
  cancelled: boolean;
}> {
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(jsonText);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }

  const parsed = rawParsed as Partial<BackupPayload>;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.reminders)) {
    throw new Error('Invalid MyReminder backup file format.');
  }

  const schemaCheck = backupPayloadSchema.safeParse({
    exportedAt: parsed.exportedAt,
    settings: parsed.settings,
    categories: parsed.categories,
    reminders: parsed.reminders,
    payments: parsed.paymentHistory,
  });
  if (!schemaCheck.success) {
    throw new Error(formatZodError(schemaCheck.error));
  }

  const cats = Array.isArray(parsed.categories) ? parsed.categories.slice(0, 50) : [];
  const rems = parsed.reminders.slice(0, 500);
  const pays = Array.isArray(parsed.paymentHistory) ? parsed.paymentHistory.slice(0, 500) : [];
  const totalItems = cats.length + rems.length + pays.length;

  let completed = 0;
  let categoriesRestored = 0;
  let remindersRestored = 0;
  let paymentsRestored = 0;
  let cancelled = false;
  const restoredReminders: Reminder[] = [];

  if (parsed.settings && typeof parsed.settings === 'object') {
    options?.onProgress?.({ phase: 'settings', completed, total: totalItems, cancelled: false });
    const s = parsed.settings;
    const sanitizedSettings: Partial<Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>> =
      {};
    if (typeof s.defaultReminderTime === 'string' && isValidTimeHHmm(s.defaultReminderTime)) {
      sanitizedSettings.defaultReminderTime = s.defaultReminderTime;
    }
    if (typeof s.sevenDayReminderEnabled === 'boolean')
      sanitizedSettings.sevenDayReminderEnabled = s.sevenDayReminderEnabled;
    if (typeof s.dailyNotificationEnabled === 'boolean')
      sanitizedSettings.dailyNotificationEnabled = s.dailyNotificationEnabled;
    if (typeof s.overdueAlertsEnabled === 'boolean')
      sanitizedSettings.overdueAlertsEnabled = s.overdueAlertsEnabled;
    if (typeof s.emailNotifications === 'boolean')
      sanitizedSettings.emailNotifications = s.emailNotifications;
    if (typeof s.pushNotifications === 'boolean')
      sanitizedSettings.pushNotifications = s.pushNotifications;
    if (typeof s.inAppNotifications === 'boolean')
      sanitizedSettings.inAppNotifications = s.inAppNotifications;
    if (typeof s.timezone === 'string') {
      sanitizedSettings.timezone = resolveSafeTimezone(s.timezone);
    }
    if (s.dateFormat) {
      sanitizedSettings.dateFormat = pickEnum(s.dateFormat, DATE_FORMAT_VALUES, 'DD MMM YYYY');
    }
    if (s.currency) {
      sanitizedSettings.currency = pickEnum(s.currency, CURRENCY_VALUES, 'INR');
    }
    if (s.theme) {
      sanitizedSettings.theme = pickEnum(s.theme, THEME_VALUES, 'light');
    }
    if (typeof s.googleCalendarSyncEnabled === 'boolean')
      sanitizedSettings.googleCalendarSyncEnabled = s.googleCalendarSyncEnabled;
    if (typeof s.googleCalendarId === 'string' && s.googleCalendarId.trim().length > 0) {
      sanitizedSettings.googleCalendarId = sanitizeUserText(s.googleCalendarId, 128) || 'primary';
    }
    if (typeof s.googleCalendarRemindersEnabled === 'boolean')
      sanitizedSettings.googleCalendarRemindersEnabled = s.googleCalendarRemindersEnabled;
    if (typeof s.recreateDeletedEvents === 'boolean')
      sanitizedSettings.recreateDeletedEvents = s.recreateDeletedEvents;

    if (Object.keys(sanitizedSettings).length > 0) {
      await updateUserSettingsData(uid, sanitizedSettings);
    }
  }

  for (const cat of cats) {
    if (options?.signal?.aborted) {
      cancelled = true;
      break;
    }
    if (cat.name && (cat.kind === 'payment' || cat.kind === 'activity')) {
      const hexColor =
        typeof cat.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(cat.color.trim())
          ? cat.color.trim()
          : '#2563EB';
      await createCustomCategory(uid, cat.name, cat.kind, hexColor);
      categoriesRestored++;
    }
    completed++;
    options?.onProgress?.({ phase: 'categories', completed, total: totalItems, cancelled: false });
  }

  for (const rem of rems) {
    if (options?.signal?.aborted) {
      cancelled = true;
      break;
    }
    const cleanTitle = clampString(rem.title, 160);
    if (!cleanTitle || !rem.dueDate || !isValidIsoDate(rem.dueDate)) {
      completed++;
      continue;
    }
    const id = generateSafeId('rem');
    const path = `users/${uid}/reminders/${id}`;
    const restoredDoc = {
      ownerId: uid,
      title: cleanTitle,
      description: clampString(rem.description || '', 1000),
      category: clampString(rem.category || 'Other', 64) || 'Other',
      isPayment: Boolean(rem.isPayment),
      amount: sanitizeAmount(rem.amount),
      currency: pickEnum(rem.currency, CURRENCY_VALUES, 'INR'),
      dueDate: rem.dueDate,
      dueTime: rem.dueTime && isValidTimeHHmm(rem.dueTime) ? rem.dueTime : '09:00',
      timezone: resolveSafeTimezone(rem.timezone || options?.settings?.timezone),
      version: 1,
      priority: pickEnum(rem.priority, PRIORITY_VALUES, 'medium'),
      status: pickEnum(rem.status, REMINDER_STATUS_VALUES, 'pending'),
      repeatFrequency: pickEnum(rem.repeatFrequency, REPEAT_VALUES, 'none'),
      customIntervalDays: Math.max(0, Math.min(3650, Math.floor(rem.customIntervalDays || 0))),
      recurringSeriesId: clampString(rem.recurringSeriesId || '', 128),
      occurrenceNumber: Math.max(1, Math.min(10000, Math.floor(rem.occurrenceNumber || 1))),
      sevenDayReminderEnabled: rem.sevenDayReminderEnabled !== false,
      notifyBrowser: rem.notifyBrowser !== false,
      notifyPush: rem.notifyPush !== false,
      notifyEmail: Boolean(rem.notifyEmail),
      notifyInApp: rem.notifyInApp !== false,
      notes: clampString(rem.notes || '', 1500),
      addToGoogleCalendar: rem.addToGoogleCalendar !== false,
      ...(rem.completedAt ? { completedAt: clampString(rem.completedAt, 40) } : {}),
      ...(rem.paymentReference ? { paymentReference: clampString(rem.paymentReference, 120) } : {}),
    };
    try {
      await setDoc(doc(db, 'users', uid, 'reminders', id), {
        ...restoredDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      remindersRestored++;
      restoredReminders.push({ id, ...restoredDoc } as Reminder);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    completed++;
    options?.onProgress?.({ phase: 'reminders', completed, total: totalItems, cancelled: false });
  }

  for (const pay of pays) {
    if (options?.signal?.aborted) {
      cancelled = true;
      break;
    }
    const cleanTitle = clampString(pay.title, 160);
    if (!cleanTitle || !pay.dueDate || !isValidIsoDate(pay.dueDate)) {
      completed++;
      continue;
    }
    await createPaymentRecord(uid, {
      reminderId: clampString(pay.reminderId || '', 128),
      title: cleanTitle,
      category: clampString(pay.category || 'Other Payments', 64) || 'Other Payments',
      amount: sanitizeAmount(pay.amount),
      currency: pickEnum(pay.currency, CURRENCY_VALUES, 'INR'),
      dueDate: pay.dueDate,
      paymentDate: pay.paymentDate && isValidIsoDate(pay.paymentDate) ? pay.paymentDate : '',
      paymentStatus: pay.paymentStatus === 'paid' ? 'paid' : 'pending',
      paymentReference: clampString(pay.paymentReference || '', 120),
      notes: clampString(pay.notes || '', 1000),
    });
    paymentsRestored++;
    completed++;
    options?.onProgress?.({ phase: 'payments', completed, total: totalItems, cancelled: false });
  }

  // Throttled, cancellable Calendar sync for restored reminders
  if (!cancelled && restoredReminders.length > 0 && options?.settings) {
    await syncRemindersBatched(restoredReminders, options.settings, {
      delayBetweenMs: 160,
      signal: options.signal,
      onProgress: (calProg) => {
        options.onProgress?.({
          phase: 'calendar',
          completed: calProg.completed,
          total: calProg.total,
          cancelled: calProg.cancelled,
        });
      },
    });
  } else if (!cancelled && restoredReminders.length > 0) {
    for (const rem of restoredReminders) {
      enqueueReminderCalendarSync('restore', rem);
    }
  }

  return { remindersRestored, paymentsRestored, categoriesRestored, cancelled };
}
