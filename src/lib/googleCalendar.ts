import { GoogleAuthProvider, reauthenticateWithPopup, User } from 'firebase/auth';
import { GoogleCalendarSyncStatus, Reminder, UserSettings } from '../types.ts';
import { auth, googleAuthProvider } from './firebase.ts';
import {
  buildGoogleCalendarEvent,
  CalendarSyncAction,
  CalendarSyncTrigger,
  computeBackoffDelayMs,
  decideCalendarSyncAction,
  deriveGoogleEventId,
} from './googleCalendarMapping.ts';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const OUTBOX_SESSION_KEY = 'myreminder_gcal_outbox_v1';
const TOKEN_DEFAULT_LIFETIME_MS = 55 * 60 * 1000; // 55 minutes safety margin before 60m expiry
const MAX_RETRY_ATTEMPTS = 4;

export type CalendarConnectionStatus =
  | 'not_connected'
  | 'connecting'
  | 'connected'
  | 'needs_reconnect'
  | 'error';

export interface CalendarSyncState {
  status: CalendarConnectionStatus;
  accountEmail: string | null;
  lastSyncAt: string | null;
  pendingCount: number;
  failedCount: number;
  isSyncing: boolean;
  lastError: string | null;
  hasEverConnected: boolean;
}

export interface ReminderSyncMetaUpdate {
  googleEventId: string;
  googleSyncedAt: string;
  googleSyncStatus: GoogleCalendarSyncStatus;
  googleSyncError: string;
}

export type SyncMetaPersister = (
  uid: string,
  reminderId: string,
  meta: ReminderSyncMetaUpdate
) => Promise<void>;

interface OutboxItem {
  reminderId: string;
  uid: string;
  action: Exclude<CalendarSyncAction, 'skip'>;
  reminder?: Reminder;
  attempts: number;
  nextAttemptAt: number;
}

// Strictly in-memory OAuth token state (NEVER stored in Firestore, localStorage, sessionStorage, logs, or backups)
let memoryAccessToken: string | null = null;
let memoryTokenExpiresAt = 0;
let memoryAccountEmail: string | null = null;

// Sync engine runtime state
let currentSettings: UserSettings | null = null;
let currentUid: string | null = null;
let metaPersister: SyncMetaPersister | null = null;
let fetchFn: typeof fetch = (...args) => globalThis.fetch(...args);
let sleepFn: (ms: number) => Promise<void> = (ms) =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));

const outbox = new Map<string, OutboxItem>();
let processingQueue = false;
let activeQueuePromise: Promise<void> | null = null;
let retryTimerId: ReturnType<typeof setTimeout> | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let sessionOutboxHydratedUid: string | null = null;

let state: CalendarSyncState = {
  status: 'not_connected',
  accountEmail: null,
  lastSyncAt: null,
  pendingCount: 0,
  failedCount: 0,
  isSyncing: false,
  lastError: null,
  hasEverConnected: false,
};

const listeners = new Set<(next: CalendarSyncState) => void>();

function emitState(partial?: Partial<CalendarSyncState>): void {
  const next: CalendarSyncState = {
    ...state,
    ...partial,
    pendingCount: outbox.size,
  };
  if (
    next.status === state.status &&
    next.accountEmail === state.accountEmail &&
    next.lastSyncAt === state.lastSyncAt &&
    next.pendingCount === state.pendingCount &&
    next.failedCount === state.failedCount &&
    next.isSyncing === state.isSyncing &&
    next.lastError === state.lastError &&
    next.hasEverConnected === state.hasEverConnected
  ) {
    return;
  }
  state = next;
  listeners.forEach((listener) => {
    try {
      listener(state);
    } catch {
      // Isolate listener errors
    }
  });
}

export function getCalendarSyncState(): CalendarSyncState {
  return state;
}

export function subscribeCalendarSyncState(listener: (next: CalendarSyncState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function registerCalendarSyncContext(opts: {
  uid: string | null;
  settings: UserSettings | null;
  persistMeta: SyncMetaPersister;
  reminders?: Reminder[];
}): void {
  currentUid = opts.uid;
  currentSettings = opts.settings;
  metaPersister = opts.persistMeta;

  if (opts.reminders) {
    const failedCount = opts.reminders.filter((r) => r.googleSyncStatus === 'error').length;
    if (failedCount !== state.failedCount) {
      emitState({ failedCount });
    }
  }
}

function persistNonSecretOutboxToSession(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    // Store ONLY reminderId, uid, action, attempts — NEVER access tokens or event payloads
    const serialized = Array.from(outbox.values()).map((item) => ({
      reminderId: item.reminderId,
      uid: item.uid,
      action: item.action,
      attempts: item.attempts,
    }));
    sessionStorage.setItem(OUTBOX_SESSION_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function clearNonSecretOutboxSession(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(OUTBOX_SESSION_KEY);
  } catch {
    // Ignore
  }
}

export function loadNonSecretOutboxIds(uid: string): { reminderId: string; action: Exclude<CalendarSyncAction, 'skip'> }[] {
  if (typeof sessionStorage === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(OUTBOX_SESSION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<{ reminderId?: string; uid?: string; action?: string }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is { reminderId: string; uid: string; action: Exclude<CalendarSyncAction, 'skip'> } =>
          item.uid === uid &&
          typeof item.reminderId === 'string' &&
          (item.action === 'upsert' || item.action === 'patch' || item.action === 'delete')
      )
      .map((item) => ({ reminderId: item.reminderId, action: item.action }));
  } catch {
    return [];
  }
}

function getCalendarId(): string {
  const id = currentSettings?.googleCalendarId?.trim();
  return id && id.length > 0 ? id : 'primary';
}

function isTokenValid(): boolean {
  return Boolean(memoryAccessToken && Date.now() < memoryTokenExpiresAt - 30_000);
}

export function hasActiveCalendarToken(): boolean {
  return isTokenValid();
}

function clearMemoryToken(): void {
  memoryAccessToken = null;
  memoryTokenExpiresAt = 0;
}

function sanitizeSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Calendar sync failed');
  // Strip any accidental bearer token strings if ever present
  return raw.replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]').slice(0, 200);
}

/**
 * Verifies the access token actually carries the `calendar.events` scope via a minimal
 * read request (maxResults=1, fields=items(id)). If the user unchecked Calendar access,
 * Google returns 403 insufficientPermissions.
 */
async function verifyCalendarScope(token: string): Promise<'granted' | 'denied' | 'unauthorized' | 'error'> {
  try {
    const res = await fetchFn(
      `${CALENDAR_API_BASE}/calendars/primary/events?maxResults=1&fields=items(id)`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    if (res.ok) return 'granted';
    if (res.status === 401) return 'unauthorized';
    if (res.status === 403) return 'denied';
    return 'error';
  } catch {
    // Offline or network hiccup: optimistically trust freshly issued token until online
    return typeof navigator !== 'undefined' && navigator.onLine === false ? 'granted' : 'error';
  }
}

/**
 * Stores a freshly acquired OAuth access token strictly in memory and verifies Calendar scope.
 */
export async function acceptCalendarAccessToken(
  token: string | null | undefined,
  email: string | null | undefined,
  expiresInSeconds?: number
): Promise<boolean> {
  if (!token) {
    clearMemoryToken();
    emitState({
      status: state.hasEverConnected ? 'needs_reconnect' : 'not_connected',
      accountEmail: email ?? memoryAccountEmail,
      lastError: null,
    });
    return false;
  }

  emitState({ status: 'connecting', accountEmail: email ?? memoryAccountEmail, lastError: null });

  const check = await verifyCalendarScope(token);
  if (check === 'granted') {
    memoryAccessToken = token;
    memoryTokenExpiresAt =
      Date.now() + (expiresInSeconds ? Math.max(60, expiresInSeconds - 60) * 1000 : TOKEN_DEFAULT_LIFETIME_MS);
    memoryAccountEmail = email ?? memoryAccountEmail;

    emitState({
      status: 'connected',
      accountEmail: memoryAccountEmail,
      lastError: null,
      hasEverConnected: true,
    });

    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type: 'calendar_connected' });
      } catch {
        // Ignore
      }
    }

    void processOutboxQueue();
    return true;
  }

  clearMemoryToken();
  if (check === 'denied') {
    emitState({
      status: 'not_connected',
      accountEmail: email ?? memoryAccountEmail,
      lastError: 'Google Calendar permission was not granted. You can connect anytime in Settings.',
    });
    return false;
  }

  emitState({
    status: 'needs_reconnect',
    accountEmail: email ?? memoryAccountEmail,
    lastError: 'Unable to verify Google Calendar access. Click Reconnect to try again.',
  });
  return false;
}

/**
 * Marks Google Calendar as needing a user-initiated reconnect (for example after a full
 * page reload where Firebase Auth is still signed in but the in-memory OAuth access token
 * is no longer present). Never opens popups automatically.
 */
export function markCalendarNeedsReconnect(userEmail: string | null): void {
  if (isTokenValid()) return;
  if (state.status !== 'not_connected' || state.lastError) return;
  emitState({
    status: 'needs_reconnect',
    accountEmail: userEmail ?? memoryAccountEmail,
    lastError: null,
  });
}

/**
 * User-gesture connect / reconnect flow using Firebase `reauthenticateWithPopup`
 * with the Google Calendar scope.
 */
export async function connectGoogleCalendarWithPopup(user?: User | null): Promise<{
  connected: boolean;
  message: string;
}> {
  const targetUser = user ?? auth.currentUser;
  if (!targetUser) {
    return { connected: false, message: 'Sign in with Google first.' };
  }

  emitState({ status: 'connecting', accountEmail: targetUser.email, lastError: null });

  try {
    const result = await reauthenticateWithPopup(targetUser, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token = credential?.accessToken;
    const ok = await acceptCalendarAccessToken(token, result.user.email);
    if (ok) {
      return {
        connected: true,
        message: 'Google Calendar connected. Reminders will sync automatically.',
      };
    }
    return {
      connected: false,
      message: 'Google Calendar permission was not granted. Check the Calendar access box when signing in.',
    };
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      emitState({
        status: state.hasEverConnected ? 'needs_reconnect' : 'not_connected',
        lastError: 'Google Calendar connection was cancelled.',
      });
      return { connected: false, message: 'Popup was closed before completing Google Calendar connection.' };
    }
    if (code === 'auth/popup-blocked') {
      emitState({
        status: 'needs_reconnect',
        lastError: 'Popup blocked by browser. Please allow popups for this site and click Reconnect.',
      });
      return {
        connected: false,
        message: 'Your browser blocked the sign-in popup. Allow popups and try again.',
      };
    }
    const detail = sanitizeSyncError(err);
    emitState({ status: 'error', lastError: detail });
    return { connected: false, message: detail };
  }
}

/**
 * Disconnects Google Calendar sync locally (clears in-memory token and pending queue;
 * keeps already-created events in Google Calendar).
 */
export function disconnectGoogleCalendar(): void {
  clearMemoryToken();
  outbox.clear();
  sessionOutboxHydratedUid = null;
  clearNonSecretOutboxSession();
  if (retryTimerId) {
    globalThis.clearTimeout(retryTimerId);
    retryTimerId = null;
  }
  emitState({
    status: 'not_connected',
    isSyncing: false,
    lastError: null,
  });
}

/**
 * Clears all in-memory token state and outbox on Firebase sign-out.
 */
export function resetCalendarSyncOnSignOut(): void {
  clearMemoryToken();
  memoryAccountEmail = null;
  currentUid = null;
  currentSettings = null;
  outbox.clear();
  sessionOutboxHydratedUid = null;
  clearNonSecretOutboxSession();
  if (retryTimerId) {
    globalThis.clearTimeout(retryTimerId);
    retryTimerId = null;
  }
  emitState({
    status: 'not_connected',
    accountEmail: null,
    lastSyncAt: null,
    pendingCount: 0,
    failedCount: 0,
    isSyncing: false,
    lastError: null,
    hasEverConnected: false,
  });
}

interface CalendarApiCallResult {
  ok: boolean;
  status: number;
  eventId?: string;
  retryable?: boolean;
  retryAfterHeader?: string | null;
  unauthorized?: boolean;
  insufficientScope?: boolean;
  errorMessage?: string;
}

async function parseErrorReason(res: Response): Promise<{ reason: string; message: string }> {
  try {
    const body = (await res.json()) as {
      error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> };
    };
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const message = body?.error?.message ?? `HTTP ${res.status}`;
    return { reason, message };
  } catch {
    return { reason: '', message: `HTTP ${res.status}` };
  }
}

/**
 * Executes a single Calendar REST operation (upsert, patch, or delete) using the supplied token.
 * Exported for unit testing with mocked fetch.
 */
export async function executeCalendarOperation(opts: {
  action: Exclude<CalendarSyncAction, 'skip'>;
  reminderId: string;
  reminder?: Reminder;
  settings: Pick<UserSettings, 'timezone' | 'googleCalendarId' | 'googleCalendarRemindersEnabled' | 'recreateDeletedEvents'>;
  token: string;
  customFetch?: typeof fetch;
}): Promise<CalendarApiCallResult> {
  const fetcher = opts.customFetch ?? fetchFn;
  const calendarId = encodeURIComponent(opts.settings.googleCalendarId?.trim() || 'primary');
  const eventId = opts.reminder?.googleEventId || deriveGoogleEventId(opts.reminderId);
  const encodedEventId = encodeURIComponent(eventId);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    'Content-Type': 'application/json',
  };

  const handleHttpFailure = async (res: Response): Promise<CalendarApiCallResult> => {
    const { reason, message } = await parseErrorReason(res);
    if (res.status === 401) {
      return { ok: false, status: 401, unauthorized: true, errorMessage: 'Session expired — reconnect Google Calendar' };
    }
    if (res.status === 403 && (reason === 'insufficientPermissions' || reason === 'forbidden')) {
      return { ok: false, status: 403, insufficientScope: true, errorMessage: 'Calendar permission missing' };
    }
    if (
      res.status === 429 ||
      res.status >= 500 ||
      (res.status === 403 && (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded'))
    ) {
      return {
        ok: false,
        status: res.status,
        retryable: true,
        retryAfterHeader: res.headers.get('Retry-After'),
        errorMessage: `Temporary Google Calendar limit (${res.status})`,
      };
    }
    return { ok: false, status: res.status, errorMessage: sanitizeSyncError(message) };
  };

  try {
    if (opts.action === 'delete') {
      const res = await fetcher(`${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodedEventId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${opts.token}` },
      });
      if (res.ok || res.status === 204 || res.status === 404 || res.status === 410) {
        return { ok: true, status: res.status, eventId: '' };
      }
      return handleHttpFailure(res);
    }

    if (!opts.reminder) {
      return { ok: false, status: 400, errorMessage: 'Missing reminder payload' };
    }

    const payload = buildGoogleCalendarEvent(opts.reminder, opts.settings);
    const { id: _payloadId, ...patchBody } = payload;

    if (opts.action === 'upsert') {
      const insertRes = await fetcher(`${CALENDAR_API_BASE}/calendars/${calendarId}/events`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (insertRes.ok) {
        return { ok: true, status: insertRes.status, eventId: payload.id };
      }
      if (insertRes.status === 409) {
        // Deterministic ID already exists — fall back seamlessly to PATCH
        const patchRes = await fetcher(
          `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodeURIComponent(payload.id)}`,
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify(patchBody),
          }
        );
        if (patchRes.ok) {
          return { ok: true, status: patchRes.status, eventId: payload.id };
        }
        return handleHttpFailure(patchRes);
      }
      return handleHttpFailure(insertRes);
    }

    // action === 'patch'
    const patchRes = await fetcher(
      `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodedEventId}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patchBody),
      }
    );
    if (patchRes.ok) {
      return { ok: true, status: patchRes.status, eventId };
    }
    if (patchRes.status === 404 || patchRes.status === 410) {
      if (opts.settings.recreateDeletedEvents !== false) {
        // Event was manually deleted on Google Calendar — recreate it cleanly
        const recreatePayload = {
          ...payload,
          id: patchRes.status === 410 ? deriveGoogleEventId(`${opts.reminder.id}_r${Date.now().toString(36)}`) : payload.id,
        };
        const insertRes = await fetcher(`${CALENDAR_API_BASE}/calendars/${calendarId}/events`, {
          method: 'POST',
          headers,
          body: JSON.stringify(recreatePayload),
        });
        if (insertRes.ok) {
          return { ok: true, status: insertRes.status, eventId: recreatePayload.id };
        }
        return handleHttpFailure(insertRes);
      }
      return { ok: true, status: patchRes.status, eventId: '' };
    }
    return handleHttpFailure(patchRes);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      retryable: true,
      errorMessage: sanitizeSyncError(err),
    };
  }
}

async function persistMetaSafe(uid: string, reminderId: string, meta: ReminderSyncMetaUpdate): Promise<void> {
  if (!metaPersister) return;
  try {
    await metaPersister(uid, reminderId, meta);
  } catch {
    // Do not break UI or queue if Firestore doc was deleted concurrently
  }
}

async function runLocked(work: () => Promise<void>): Promise<void> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: { request: (name: string, cb: () => Promise<void>) => Promise<void> } }) : null;
  if (nav?.locks?.request) {
    await nav.locks.request('myreminder-gcal-sync', work);
    return;
  }
  await work();
}

export function processOutboxQueue(): Promise<void> {
  if (activeQueuePromise) return activeQueuePromise;
  if (processingQueue || outbox.size === 0) return Promise.resolve();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitState({ isSyncing: false });
    return Promise.resolve();
  }
  if (!isTokenValid()) {
    emitState({
      status: state.status === 'not_connected' ? 'not_connected' : 'needs_reconnect',
      isSyncing: false,
    });
    return Promise.resolve();
  }

  processingQueue = true;
  emitState({ isSyncing: true });

  const runPromise = (async () => {
    try {
      await runLocked(async () => {
        while (outbox.size > 0) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            break;
          }

          if (!isTokenValid()) {
            emitState({ status: 'needs_reconnect', isSyncing: false });
            break;
          }

          const now = Date.now();
          const readyEntry = Array.from(outbox.values()).find((item) => item.nextAttemptAt <= now);
          if (!readyEntry) {
            const soonest = Math.min(...Array.from(outbox.values()).map((i) => i.nextAttemptAt));
            const delay = Math.max(250, soonest - now);
            if (retryTimerId) globalThis.clearTimeout(retryTimerId);
            retryTimerId = globalThis.setTimeout(() => {
              retryTimerId = null;
              void processOutboxQueue();
            }, delay);
            break;
          }

          const token = memoryAccessToken;
          const settings = currentSettings;
          if (!token || !settings) break;

          const result = await executeCalendarOperation({
            action: readyEntry.action,
            reminderId: readyEntry.reminderId,
            reminder: readyEntry.reminder,
            settings,
            token,
          });

          if (result.ok) {
            outbox.delete(readyEntry.reminderId);
            persistNonSecretOutboxToSession();
            const syncedAt = new Date().toISOString();
            if (readyEntry.action !== 'delete') {
              await persistMetaSafe(readyEntry.uid, readyEntry.reminderId, {
                googleEventId: result.eventId ?? deriveGoogleEventId(readyEntry.reminderId),
                googleSyncedAt: syncedAt,
                googleSyncStatus: 'synced',
                googleSyncError: '',
              });
            } else if (readyEntry.reminder && readyEntry.reminder.status !== 'cancelled') {
              await persistMetaSafe(readyEntry.uid, readyEntry.reminderId, {
                googleEventId: '',
                googleSyncedAt: syncedAt,
                googleSyncStatus: 'synced',
                googleSyncError: '',
              });
            }
            emitState({ status: 'connected', lastSyncAt: syncedAt, lastError: null });
            continue;
          }

          if (result.unauthorized) {
            clearMemoryToken();
            emitState({
              status: 'needs_reconnect',
              lastError: 'Google Calendar session expired. Click Reconnect to resume syncing.',
            });
            break;
          }

          if (result.insufficientScope) {
            clearMemoryToken();
            emitState({
              status: 'not_connected',
              lastError: 'Google Calendar permission is required to sync events.',
            });
            break;
          }

          if (result.retryable && readyEntry.attempts < MAX_RETRY_ATTEMPTS) {
            const nextAttempts = readyEntry.attempts + 1;
            const delayMs = computeBackoffDelayMs(nextAttempts, result.retryAfterHeader);
            readyEntry.attempts = nextAttempts;
            readyEntry.nextAttemptAt = Date.now() + delayMs;
            outbox.set(readyEntry.reminderId, readyEntry);
            persistNonSecretOutboxToSession();
            await sleepFn(Math.min(delayMs, 2500));
            continue;
          }

          // Permanent failure or retries exhausted
          outbox.delete(readyEntry.reminderId);
          persistNonSecretOutboxToSession();
          const errMsg = sanitizeSyncError(result.errorMessage);
          if (readyEntry.action !== 'delete') {
            await persistMetaSafe(readyEntry.uid, readyEntry.reminderId, {
              googleEventId: readyEntry.reminder?.googleEventId || '',
              googleSyncedAt: readyEntry.reminder?.googleSyncedAt || '',
              googleSyncStatus: 'error',
              googleSyncError: errMsg,
            });
          }
          emitState({ lastError: errMsg });
        }
      });
    } finally {
      processingQueue = false;
      activeQueuePromise = null;
      emitState({ isSyncing: false });
    }
  })();

  activeQueuePromise = runPromise;
  return runPromise;
}

/**
 * Enqueues a reminder for Google Calendar sync (coalescing rapid edits by reminderId).
 * Never throws; never blocks the primary Firestore write UX.
 */
export function enqueueReminderCalendarSync(
  trigger: CalendarSyncTrigger,
  reminder: Reminder,
  settingsOverride?: UserSettings | null
): void {
  const settings = settingsOverride ?? currentSettings;
  const globalEnabled = settings?.googleCalendarSyncEnabled !== false;
  const action = decideCalendarSyncAction(trigger, reminder, globalEnabled);
  if (action === 'skip') return;

  outbox.set(reminder.id, {
    reminderId: reminder.id,
    uid: reminder.ownerId,
    action,
    reminder,
    attempts: 0,
    nextAttemptAt: Date.now(),
  });
  persistNonSecretOutboxToSession();
  emitState();

  const targetEventId = reminder.googleEventId || deriveGoogleEventId(reminder.id);
  const needsMetaUpdate =
    action !== 'delete' &&
    reminder.status !== 'cancelled' &&
    (reminder.googleSyncStatus !== 'pending' ||
      reminder.googleEventId !== targetEventId ||
      Boolean(reminder.googleSyncError));
  if (needsMetaUpdate) {
    void persistMetaSafe(reminder.ownerId, reminder.id, {
      googleEventId: targetEventId,
      googleSyncedAt: reminder.googleSyncedAt || '',
      googleSyncStatus: 'pending',
      googleSyncError: '',
    });
  }

  if (isTokenValid()) {
    void processOutboxQueue();
  }
}

/**
 * Enqueues deletion of a reminder's Google Calendar event.
 */
export function enqueueReminderCalendarDelete(
  uid: string,
  reminderId: string,
  settingsOverride?: UserSettings | null
): void {
  const settings = settingsOverride ?? currentSettings;
  if (settings?.googleCalendarSyncEnabled === false) return;

  outbox.set(reminderId, {
    reminderId,
    uid,
    action: 'delete',
    attempts: 0,
    nextAttemptAt: Date.now(),
  });
  persistNonSecretOutboxToSession();
  emitState();
  if (isTokenValid()) {
    void processOutboxQueue();
  }
}

/**
 * Backfills all unsynced active reminders (and replays any non-secret session outbox items)
 * on first connect, reconnect, or explicit "Sync all now".
 */
export async function syncAllRemindersToCalendar(
  reminders: Reminder[],
  settings: UserSettings,
  options?: { onlyPendingOrFailed?: boolean }
): Promise<{ queued: number }> {
  if (settings.googleCalendarSyncEnabled === false) {
    return { queued: 0 };
  }

  let queued = 0;
  for (const rem of reminders) {
    if (rem.status === 'cancelled') continue;
    if (rem.addToGoogleCalendar === false) {
      if (rem.googleEventId) {
        enqueueReminderCalendarSync('update', rem, settings);
        queued++;
      }
      continue;
    }

    if (options?.onlyPendingOrFailed) {
      if (rem.googleSyncStatus === 'error' || rem.googleSyncStatus === 'pending' || !rem.googleEventId) {
        enqueueReminderCalendarSync('backfill', rem, settings);
        queued++;
      }
    } else {
      enqueueReminderCalendarSync(rem.googleEventId ? 'update' : 'backfill', rem, settings);
      queued++;
    }
  }

  await processOutboxQueue();
  return { queued };
}

/**
 * Rehydrates any pending non-secret outbox IDs saved in sessionStorage across a page refresh
 * and enqueues any reminders marked `googleSyncStatus === 'pending'`.
 */
export function reconcilePendingCalendarSyncs(uid: string, reminders: Reminder[], settings: UserSettings): void {
  if (settings.googleCalendarSyncEnabled === false) return;
  const byId = new Map(reminders.map((r) => [r.id, r]));
  let mutated = false;

  if (sessionOutboxHydratedUid !== uid) {
    sessionOutboxHydratedUid = uid;
    const stored = loadNonSecretOutboxIds(uid);
    for (const item of stored) {
      if (outbox.has(item.reminderId)) continue;
      if (item.action === 'delete') {
        outbox.set(item.reminderId, {
          reminderId: item.reminderId,
          uid,
          action: 'delete',
          attempts: 0,
          nextAttemptAt: Date.now(),
        });
        mutated = true;
      } else {
        const rem = byId.get(item.reminderId);
        if (rem && rem.status !== 'cancelled') {
          const action = decideCalendarSyncAction('update', rem, true);
          if (action !== 'skip') {
            outbox.set(rem.id, {
              reminderId: rem.id,
              uid,
              action,
              reminder: rem,
              attempts: 0,
              nextAttemptAt: Date.now(),
            });
            mutated = true;
          }
        }
      }
    }
  }

  for (const rem of reminders) {
    if (rem.status !== 'cancelled' && rem.addToGoogleCalendar !== false && rem.googleSyncStatus === 'pending') {
      const existing = outbox.get(rem.id);
      if (!existing) {
        outbox.set(rem.id, {
          reminderId: rem.id,
          uid,
          action: rem.googleEventId ? 'patch' : 'upsert',
          reminder: rem,
          attempts: 0,
          nextAttemptAt: Date.now(),
        });
        mutated = true;
      } else if (existing.reminder !== rem) {
        existing.reminder = rem;
      }
    }
  }

  if (mutated) {
    persistNonSecretOutboxToSession();
    emitState();
  }
  if (outbox.size > 0 && isTokenValid()) {
    void processOutboxQueue();
  }
}

/**
 * Deletes every Google Calendar event created by MyReminder for the authenticated user
 * using `privateExtendedProperty` filters. Must only be called after explicit user confirmation.
 */
export async function removeAllMyReminderCalendarEvents(
  uid: string,
  reminders: Reminder[],
  settings: UserSettings
): Promise<{ deletedCount: number; failedCount: number; message: string }> {
  if (!isTokenValid() || !memoryAccessToken) {
    emitState({ status: 'needs_reconnect' });
    return {
      deletedCount: 0,
      failedCount: 0,
      message: 'Reconnect Google Calendar first before removing calendar events.',
    };
  }

  const token = memoryAccessToken!;
  const calendarId = encodeURIComponent(settings.googleCalendarId?.trim() || 'primary');
  let pageToken: string | undefined;
  const eventIdsToDelete = new Set<string>();

  emitState({ isSyncing: true, lastError: null });

  try {
    do {
      const params = new URLSearchParams();
      params.append('privateExtendedProperty', 'source=myreminder');
      params.append('privateExtendedProperty', `ownerUid=${uid}`);
      params.append('maxResults', '250');
      params.append('fields', 'nextPageToken,items(id)');
      if (pageToken) params.append('pageToken', pageToken);

      const listRes = await fetchFn(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events?${params.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (listRes.status === 401) {
        clearMemoryToken();
        emitState({ status: 'needs_reconnect', isSyncing: false });
        return { deletedCount: 0, failedCount: 0, message: 'Google Calendar session expired. Please reconnect.' };
      }

      if (!listRes.ok) {
        const { message } = await parseErrorReason(listRes);
        emitState({ isSyncing: false, lastError: sanitizeSyncError(message) });
        return { deletedCount: 0, failedCount: 0, message: `Unable to list calendar events: ${message}` };
      }

      const data = (await listRes.json()) as { nextPageToken?: string; items?: Array<{ id?: string }> };
      for (const item of data.items ?? []) {
        if (item.id) eventIdsToDelete.add(item.id);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    let deletedCount = 0;
    let failedCount = 0;

    for (const eventId of eventIdsToDelete) {
      const delRes = await fetchFn(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (delRes.ok || delRes.status === 204 || delRes.status === 404 || delRes.status === 410) {
        deletedCount++;
      } else {
        failedCount++;
      }
    }

    // Clear stored googleEventId metadata on local Firestore reminders
    for (const rem of reminders) {
      if (rem.googleEventId && rem.status !== 'cancelled') {
        await persistMetaSafe(uid, rem.id, {
          googleEventId: '',
          googleSyncedAt: '',
          googleSyncStatus: 'pending',
          googleSyncError: '',
        });
      }
    }

    outbox.clear();
    clearNonSecretOutboxSession();

    const msg =
      deletedCount === 0 && failedCount === 0
        ? 'No MyReminder events were found in your Google Calendar.'
        : `Removed ${deletedCount} MyReminder event${deletedCount === 1 ? '' : 's'} from Google Calendar${failedCount > 0 ? ` (${failedCount} failed)` : ''}.`;

    emitState({ isSyncing: false, lastError: failedCount > 0 ? msg : null });
    return { deletedCount, failedCount, message: msg };
  } catch (err) {
    const detail = sanitizeSyncError(err);
    emitState({ isSyncing: false, lastError: detail });
    return { deletedCount: 0, failedCount: 1, message: detail };
  }
}

/**
 * Installs window `online`, `focus`, and cross-tab BroadcastChannel listeners once.
 */
let listenersInstalled = false;
export function initCalendarSyncLifecycleListeners(): void {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;

  window.addEventListener('online', () => {
    if (outbox.size > 0) {
      void processOutboxQueue();
    }
  });

  window.addEventListener('focus', () => {
    if (outbox.size > 0 && navigator.onLine && isTokenValid()) {
      void processOutboxQueue();
    }
  });

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannel = new BroadcastChannel('myreminder-gcal');
      broadcastChannel.onmessage = (ev) => {
        if (ev.data?.type === 'calendar_connected' && outbox.size > 0 && isTokenValid()) {
          void processOutboxQueue();
        }
      };
    } catch {
      broadcastChannel = null;
    }
  }
}

/**
 * Test-only dependency injection helpers for deterministic Vitest unit tests.
 */
export function __setCalendarTestHooks(hooks: {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  token?: string | null;
  expiresAt?: number;
  settings?: UserSettings | null;
  persistMeta?: SyncMetaPersister | null;
}): void {
  if (hooks.fetch) fetchFn = hooks.fetch;
  if (hooks.sleep) sleepFn = hooks.sleep;
  if (hooks.token !== undefined) {
    memoryAccessToken = hooks.token;
    memoryTokenExpiresAt = hooks.expiresAt ?? (hooks.token ? Date.now() + TOKEN_DEFAULT_LIFETIME_MS : 0);
  }
  if (hooks.settings !== undefined) currentSettings = hooks.settings;
  if (hooks.persistMeta !== undefined) metaPersister = hooks.persistMeta;
}

export function __resetCalendarTestState(): void {
  fetchFn = (...args) => globalThis.fetch(...args);
  sleepFn = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));
  resetCalendarSyncOnSignOut();
  metaPersister = null;
}

export { getCalendarId };
