import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CurrencyCode,
  CustomCategory,
  DEFAULT_USER_SETTINGS,
  DeviceRecord,
  NotificationChannel,
  NotificationLog,
  PaymentRecord,
  PushSubscriptionRecord,
  Reminder,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  enqueueReminderCalendarDelete,
  enqueueReminderCalendarSync,
  ReminderSyncMetaUpdate,
} from './googleCalendar.ts';
import {
  addCalendarDays,
  calculateNextOccurrenceDate,
  evaluateSevenDayReminder,
  getTodayInTimezone,
} from './reminderEngine.ts';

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

function detectDeviceMeta(): { deviceName: string; platform: string; browser: string; isStandalone: boolean } {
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
  return val.trim().slice(0, maxLen);
}

function sanitizeAmount(val: number | string | undefined | null): number {
  const num = typeof val === 'string' ? Number(val) : Number(val ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(1_000_000_000, Math.round(num * 100) / 100);
}

export async function ensureUserBootstrap(user: User): Promise<void> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const displayName = clampString(user.displayName || user.email?.split('@')[0] || 'MyReminder User', 100);
    const email = clampString(user.email || 'user@example.com', 254);
    const photoURL = clampString(user.photoURL || '', 500);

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
  onData: (profile: UserProfile | null) => void
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as UserProfile) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeUserSettings(
  uid: string,
  onData: (settings: UserSettings) => void
): Unsubscribe {
  const path = `users/${uid}/settings/preferences`;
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
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeReminders(uid: string, onData: (items: Reminder[]) => void): Unsubscribe {
  const path = `users/${uid}/reminders`;
  const q = query(collection(db, 'users', uid, 'reminders'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<Reminder, 'id'>), id: d.id }))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueTime.localeCompare(b.dueTime));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribePaymentHistory(uid: string, onData: (items: PaymentRecord[]) => void): Unsubscribe {
  const path = `users/${uid}/payment_history`;
  const q = query(collection(db, 'users', uid, 'payment_history'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<PaymentRecord, 'id'>), id: d.id }))
        .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeNotificationLogs(uid: string, onData: (items: NotificationLog[]) => void): Unsubscribe {
  const path = `users/${uid}/notification_logs`;
  const q = query(collection(db, 'users', uid, 'notification_logs'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<NotificationLog, 'id'>), id: d.id }))
        .sort((a, b) => b.notificationDate.localeCompare(a.notificationDate) || a.dueDate.localeCompare(b.dueDate));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeCustomCategories(uid: string, onData: (items: CustomCategory[]) => void): Unsubscribe {
  const path = `users/${uid}/categories`;
  const q = query(collection(db, 'users', uid, 'categories'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<CustomCategory, 'id'>), id: d.id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeDevices(uid: string, onData: (items: DeviceRecord[]) => void): Unsubscribe {
  const path = `users/${uid}/devices`;
  const q = query(collection(db, 'users', uid, 'devices'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as Omit<DeviceRecord, 'id'>), id: d.id }))
        .sort((a, b) => b.lastSyncAt.localeCompare(a.lastSyncAt));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribePushSubscriptions(
  uid: string,
  onData: (items: PushSubscriptionRecord[]) => void
): Unsubscribe {
  const path = `users/${uid}/push_subscriptions`;
  const q = query(collection(db, 'users', uid, 'push_subscriptions'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ ...(d.data() as Omit<PushSubscriptionRecord, 'id'>), id: d.id }));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function updateUserProfileData(
  uid: string,
  updates: { displayName: string; phone: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampString(updates.displayName, 100) || 'MyReminder User',
      phone: clampString(updates.phone, 30),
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
  const path = `users/${uid}/settings/preferences`;
  try {
    await updateDoc(doc(db, 'users', uid, 'settings', 'preferences'), {
      ...updates,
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
      googleEventId: clampString(meta.googleEventId, 1024),
      googleSyncedAt: clampString(meta.googleSyncedAt, 40),
      googleSyncStatus: meta.googleSyncStatus,
      googleSyncError: clampString(meta.googleSyncError, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createReminder(uid: string, input: ReminderInput): Promise<string> {
  const id = generateSafeId('rem');
  const seriesId = input.repeatFrequency !== 'none' ? generateSafeId('ser') : '';
  const path = `users/${uid}/reminders/${id}`;

  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: clampString(input.title, 160),
    description: clampString(input.description, 1000),
    category: clampString(input.category, 64) || 'Other',
    isPayment: Boolean(input.isPayment),
    amount: sanitizeAmount(input.amount),
    currency: input.currency,
    dueDate: input.dueDate,
    dueTime: input.dueTime || '09:00',
    priority: input.priority,
    status: 'pending',
    repeatFrequency: input.repeatFrequency,
    customIntervalDays: Math.max(0, Math.min(3650, Math.floor(input.customIntervalDays || 0))),
    recurringSeriesId: seriesId,
    occurrenceNumber: 1,
    sevenDayReminderEnabled: Boolean(input.sevenDayReminderEnabled),
    notifyBrowser: Boolean(input.notifyBrowser),
    notifyPush: Boolean(input.notifyPush),
    notifyEmail: Boolean(input.notifyEmail),
    notifyInApp: Boolean(input.notifyInApp),
    notes: clampString(input.notes, 1500),
    addToGoogleCalendar: input.addToGoogleCalendar !== false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.paymentReference) {
    payload.paymentReference = clampString(input.paymentReference, 120);
  }
  if (input.attachmentName && input.attachmentDataUrl && input.attachmentDataUrl.length <= 280_000) {
    payload.attachmentName = clampString(input.attachmentName, 160);
    payload.attachmentType = clampString(input.attachmentType || 'application/octet-stream', 80);
    payload.attachmentSize = Math.max(0, Math.min(262_144, Math.floor(input.attachmentSize || 0)));
    payload.attachmentDataUrl = input.attachmentDataUrl;
  }

  try {
    await setDoc(doc(db, 'users', uid, 'reminders', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  // Fire-and-forget Google Calendar sync after Firestore write succeeds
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

  // If this reminder is a payment, also create a linked pending payment ledger record
  if (input.isPayment && sanitizeAmount(input.amount) > 0) {
    await createPaymentRecord(uid, {
      reminderId: id,
      title: clampString(input.title, 160),
      category: clampString(input.category, 64) || 'Other Payments',
      amount: sanitizeAmount(input.amount),
      currency: input.currency,
      dueDate: input.dueDate,
      paymentDate: '',
      paymentStatus: 'pending',
      paymentReference: clampString(input.paymentReference || '', 120),
      notes: clampString(input.notes || input.description, 1000),
    });
  }

  return id;
}

export async function updateReminderDetails(
  uid: string,
  reminderId: string,
  input: ReminderInput,
  existingReminder?: Reminder | null
): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  const updates: Record<string, unknown> = {
    title: clampString(input.title, 160),
    description: clampString(input.description, 1000),
    category: clampString(input.category, 64) || 'Other',
    isPayment: Boolean(input.isPayment),
    amount: sanitizeAmount(input.amount),
    currency: input.currency,
    dueDate: input.dueDate,
    dueTime: input.dueTime || '09:00',
    priority: input.priority,
    repeatFrequency: input.repeatFrequency,
    customIntervalDays: Math.max(0, Math.min(3650, Math.floor(input.customIntervalDays || 0))),
    sevenDayReminderEnabled: Boolean(input.sevenDayReminderEnabled),
    notifyBrowser: Boolean(input.notifyBrowser),
    notifyPush: Boolean(input.notifyPush),
    notifyEmail: Boolean(input.notifyEmail),
    notifyInApp: Boolean(input.notifyInApp),
    notes: clampString(input.notes, 1500),
    addToGoogleCalendar: input.addToGoogleCalendar !== false,
    updatedAt: serverTimestamp(),
  };

  if (input.paymentReference !== undefined) {
    updates.paymentReference = clampString(input.paymentReference, 120);
  }
  if (input.attachmentName !== undefined) {
    updates.attachmentName = clampString(input.attachmentName, 160);
    updates.attachmentType = clampString(input.attachmentType || '', 80);
    updates.attachmentSize = Math.max(0, Math.min(262_144, Math.floor(input.attachmentSize || 0)));
    updates.attachmentDataUrl = (input.attachmentDataUrl || '').slice(0, 280_000);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminderId), updates);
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
    paymentReference: (updates.paymentReference as string | undefined) ?? existingReminder?.paymentReference,
    addToGoogleCalendar: updates.addToGoogleCalendar as boolean,
    googleEventId: existingReminder?.googleEventId,
    googleSyncedAt: existingReminder?.googleSyncedAt,
  };
  enqueueReminderCalendarSync('update', mergedReminder);
}

export async function completeReminderAndHandleRecurrence(
  uid: string,
  reminder: Reminder,
  existingPayments: PaymentRecord[],
  timezone: string,
  paymentReference: string = ''
): Promise<{ nextOccurrenceDate: string | null }> {
  const path = `users/${uid}/reminders/${reminder.id}`;
  const todayIso = getTodayInTimezone(timezone);
  const completedAt = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      status: 'completed',
      completedAt,
      paymentReference: clampString(paymentReference || reminder.paymentReference || '', 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('complete', {
    ...reminder,
    status: 'completed',
    completedAt,
    paymentReference: clampString(paymentReference || reminder.paymentReference || '', 120),
  });

  // Record or update permanent payment history if this is a payment
  if (reminder.isPayment) {
    const linked = existingPayments.find((p) => p.reminderId === reminder.id);
    if (linked) {
      await togglePaymentRecordStatus(uid, linked.id, 'paid', todayIso, paymentReference || linked.paymentReference);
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
        paymentReference: clampString(paymentReference || reminder.paymentReference || '', 120),
        notes: clampString(reminder.notes || reminder.description, 1000),
      });
    }
  }

  // Auto-generate next occurrence if recurring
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
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      status: 'pending',
      completedAt: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('reopen', {
    ...reminder,
    status: 'pending',
    completedAt: '',
  });
}

export async function postponeReminder(uid: string, reminder: Reminder, addDays: number): Promise<string> {
  const path = `users/${uid}/reminders/${reminder.id}`;
  const newDueDate = addCalendarDays(reminder.dueDate, addDays);
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), {
      dueDate: newDueDate,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  enqueueReminderCalendarSync('postpone', {
    ...reminder,
    dueDate: newDueDate,
  });

  return newDueDate;
}

export async function snoozeReminder(uid: string, reminderId: string, snoozedUntilIso: string): Promise<void> {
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

export async function deleteReminderById(uid: string, reminderId: string): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reminders', reminderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  enqueueReminderCalendarDelete(uid, reminderId);
}

export async function createPaymentRecord(
  uid: string,
  input: Omit<PaymentRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = generateSafeId('pay');
  const path = `users/${uid}/payment_history/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'payment_history', id), {
      ownerId: uid,
      reminderId: clampString(input.reminderId, 128),
      title: clampString(input.title, 160),
      category: clampString(input.category, 64) || 'Other Payments',
      amount: sanitizeAmount(input.amount),
      currency: input.currency,
      dueDate: input.dueDate,
      paymentDate: input.paymentDate || '',
      paymentStatus: input.paymentStatus,
      paymentReference: clampString(input.paymentReference, 120),
      notes: clampString(input.notes, 1000),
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
  const path = `users/${uid}/payment_history/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'payment_history', paymentId), {
      title: clampString(input.title, 160),
      category: clampString(input.category, 64) || 'Other Payments',
      amount: sanitizeAmount(input.amount),
      currency: input.currency,
      dueDate: input.dueDate,
      paymentDate: input.paymentDate || '',
      paymentStatus: input.paymentStatus,
      paymentReference: clampString(input.paymentReference, 120),
      notes: clampString(input.notes, 1000),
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
  const path = `users/${uid}/payment_history/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'payment_history', paymentId), {
      paymentStatus: newStatus,
      paymentDate: newStatus === 'paid' ? paymentDate : '',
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
  const id = generateSafeId('cat');
  const path = `users/${uid}/categories/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'categories', id), {
      ownerId: uid,
      name: clampString(name, 60),
      kind,
      color: clampString(color, 20) || '#2563EB',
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

export async function savePushSubscriptionRecord(
  uid: string,
  subscription: { endpoint: string; p256dh: string; authKey: string }
): Promise<string> {
  const deviceId = getOrCreateLocalDeviceId();
  const subId = `sub_${deviceId}`.slice(0, 128);
  const path = `users/${uid}/push_subscriptions/${subId}`;
  try {
    const ref = doc(db, 'users', uid, 'push_subscriptions', subId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        deviceId,
        endpoint: clampString(subscription.endpoint, 1000),
        p256dh: clampString(subscription.p256dh, 256),
        authKey: clampString(subscription.authKey, 256),
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        endpoint: clampString(subscription.endpoint, 1000),
        p256dh: clampString(subscription.p256dh, 256),
        authKey: clampString(subscription.authKey, 256),
        active: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  return subId;
}

export async function removePushSubscriptionRecord(uid: string, subId: string): Promise<void> {
  const path = `users/${uid}/push_subscriptions/${subId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'push_subscriptions', subId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function markNotificationRead(uid: string, logId: string, read: boolean = true): Promise<void> {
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

export async function snoozeNotificationLog(uid: string, logId: string, snoozedUntilIso: string): Promise<void> {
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

export async function retryNotificationLog(
  uid: string,
  log: NotificationLog
): Promise<{ delivered: boolean; detail: string }> {
  const path = `users/${uid}/notification_logs/${log.id}`;
  let delivered = false;
  let detail = '';

  if (log.channel === 'browser' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(`${log.reminderTitle} Reminder`, { body: log.message, icon: '/pwa-192x192.png' });
    delivered = true;
    detail = 'Delivered via Browser Notification API';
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
 * Runs the 7-day automatic reminder engine for the authenticated user,
 * deduplicating via deterministic Firestore document IDs (`reminderId_date_type`)
 * so notifications are generated at most once per reminder per calendar day.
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

    // Double-check against server/cache to guarantee uniqueness across tabs/devices
    try {
      const existingSnap = await getDoc(logRef);
      if (existingSnap.exists()) {
        existingIds.add(evaluated.logId);
        continue;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, logPath);
    }

    let channel: NotificationChannel = 'in_app';
    const status: NotificationLog['status'] = 'sent';
    const errorDetail = '';

    // Browser notification dispatch when permitted and enabled
    if (
      settings.pushNotifications &&
      reminder.notifyBrowser &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(evaluated.headline, {
          body: evaluated.message,
          icon: '/pwa-192x192.png',
          tag: evaluated.logId,
        });
        channel = 'browser';
        alertsTriggered++;
      } catch {
        // Fallback to in-app
      }
    }

    try {
      await setDoc(logRef, {
        ownerId: uid,
        reminderId: evaluated.reminderId,
        reminderTitle: clampString(evaluated.reminderTitle, 160),
        amount: sanitizeAmount(evaluated.amount),
        currency: evaluated.currency,
        dueDate: evaluated.dueDate,
        notificationDate: evaluated.notificationDate,
        notificationType: evaluated.notificationType,
        channel,
        status,
        message: clampString(evaluated.message, 500),
        retryCount: 0,
        read: false,
        errorDetail: clampString(errorDetail, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      existingIds.add(evaluated.logId);
      createdCount++;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, logPath);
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
    'ownerId' | 'createdAt' | 'updatedAt' | 'googleEventId' | 'googleSyncedAt' | 'googleSyncStatus' | 'googleSyncError'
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
    paymentHistory: paymentHistory.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
  };
  return JSON.stringify(payload, null, 2);
}

export async function restoreUserBackupJson(
  uid: string,
  jsonText: string
): Promise<{ remindersRestored: number; paymentsRestored: number; categoriesRestored: number }> {
  const parsed = JSON.parse(jsonText) as Partial<BackupPayload>;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.reminders)) {
    throw new Error('Invalid MyReminder backup file format.');
  }

  let categoriesRestored = 0;
  let remindersRestored = 0;
  let paymentsRestored = 0;

  if (parsed.settings && typeof parsed.settings === 'object') {
    const s = parsed.settings;
    const sanitizedSettings: Partial<Omit<UserSettings, 'ownerId' | 'createdAt' | 'updatedAt'>> = {};
    if (typeof s.defaultReminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.defaultReminderTime)) {
      sanitizedSettings.defaultReminderTime = s.defaultReminderTime;
    }
    if (typeof s.sevenDayReminderEnabled === 'boolean') sanitizedSettings.sevenDayReminderEnabled = s.sevenDayReminderEnabled;
    if (typeof s.dailyNotificationEnabled === 'boolean') sanitizedSettings.dailyNotificationEnabled = s.dailyNotificationEnabled;
    if (typeof s.overdueAlertsEnabled === 'boolean') sanitizedSettings.overdueAlertsEnabled = s.overdueAlertsEnabled;
    if (typeof s.emailNotifications === 'boolean') sanitizedSettings.emailNotifications = s.emailNotifications;
    if (typeof s.pushNotifications === 'boolean') sanitizedSettings.pushNotifications = s.pushNotifications;
    if (typeof s.inAppNotifications === 'boolean') sanitizedSettings.inAppNotifications = s.inAppNotifications;
    if (typeof s.timezone === 'string' && s.timezone.length >= 1 && s.timezone.length <= 64) sanitizedSettings.timezone = s.timezone;
    if (s.dateFormat) sanitizedSettings.dateFormat = s.dateFormat;
    if (s.currency) sanitizedSettings.currency = s.currency;
    if (s.theme) sanitizedSettings.theme = s.theme;
    if (typeof s.googleCalendarSyncEnabled === 'boolean') sanitizedSettings.googleCalendarSyncEnabled = s.googleCalendarSyncEnabled;
    if (typeof s.googleCalendarId === 'string' && s.googleCalendarId.length >= 1 && s.googleCalendarId.length <= 256) {
      sanitizedSettings.googleCalendarId = s.googleCalendarId;
    }
    if (typeof s.googleCalendarRemindersEnabled === 'boolean') {
      sanitizedSettings.googleCalendarRemindersEnabled = s.googleCalendarRemindersEnabled;
    }
    if (typeof s.recreateDeletedEvents === 'boolean') {
      sanitizedSettings.recreateDeletedEvents = s.recreateDeletedEvents;
    }
    if (Object.keys(sanitizedSettings).length > 0) {
      await updateUserSettingsData(uid, sanitizedSettings);
    }
  }

  if (Array.isArray(parsed.categories)) {
    for (const cat of parsed.categories.slice(0, 50)) {
      if (cat.name && (cat.kind === 'payment' || cat.kind === 'activity')) {
        await createCustomCategory(uid, cat.name, cat.kind, cat.color || '#2563EB');
        categoriesRestored++;
      }
    }
  }

  for (const rem of parsed.reminders.slice(0, 500)) {
    if (!rem.title || !rem.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(rem.dueDate)) continue;
    const id = generateSafeId('rem');
    const path = `users/${uid}/reminders/${id}`;
    const restoredDoc = {
      ownerId: uid,
      title: clampString(rem.title, 160),
      description: clampString(rem.description || '', 1000),
      category: clampString(rem.category || 'Other', 64),
      isPayment: Boolean(rem.isPayment),
      amount: sanitizeAmount(rem.amount),
      currency: rem.currency || 'INR',
      dueDate: rem.dueDate,
      dueTime: rem.dueTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(rem.dueTime) ? rem.dueTime : '09:00',
      priority: rem.priority || 'medium',
      status: rem.status || 'pending',
      repeatFrequency: rem.repeatFrequency || 'none',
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
      enqueueReminderCalendarSync('restore', { id, ...restoredDoc } as Reminder);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  if (Array.isArray(parsed.paymentHistory)) {
    for (const pay of parsed.paymentHistory.slice(0, 500)) {
      if (!pay.title || !pay.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(pay.dueDate)) continue;
      await createPaymentRecord(uid, {
        reminderId: clampString(pay.reminderId || '', 128),
        title: clampString(pay.title, 160),
        category: clampString(pay.category || 'Other Payments', 64),
        amount: sanitizeAmount(pay.amount),
        currency: pay.currency || 'INR',
        dueDate: pay.dueDate,
        paymentDate: pay.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(pay.paymentDate) ? pay.paymentDate : '',
        paymentStatus: pay.paymentStatus === 'paid' ? 'paid' : 'pending',
        paymentReference: clampString(pay.paymentReference || '', 120),
        notes: clampString(pay.notes || '', 1000),
      });
      paymentsRestored++;
    }
  }

  return { remindersRestored, paymentsRestored, categoriesRestored };
}
