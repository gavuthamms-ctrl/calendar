import {
  GoogleAuthProvider,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  User,
} from 'firebase/auth';
import {
  CalendarPullChange,
  GlobalSyncStatus,
  GoogleCalendarSyncStatus,
  Reminder,
  UserSettings,
} from '../types.ts';
import { detectInAppBrowser, isEmbeddedIframe, shouldPreferRedirectAuth } from './authHelpers.ts';
import { parseGoogleEventStart, resolveSafeTimezone } from './dateUtils.ts';
import { auth, googleAuthProvider } from './firebase.ts';
import {
  buildGoogleCalendarEvent,
  CalendarSyncAction,
  CalendarSyncTrigger,
  computeBackoffDelayMs,
  decideCalendarSyncAction,
  deriveGoogleEventId,
} from './googleCalendarMapping.ts';
import {
  clearSyncQueue,
  collapseQueueOperation,
  enqueueSyncOperation,
  getQueuedOperations,
  QueueOperationKind,
  removeSyncOperation,
  SyncQueueItem,
  updateSyncOperationRetry,
} from './offlineQueue.ts';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const SYNC_CURSOR_STORAGE_PREFIX = 'myreminder_gcal_sync_cursor_v1_';
const TOKEN_DEFAULT_LIFETIME_MS = 60 * 60 * 1000; // Standard Google OAuth access token lifetime (60m)
export const TOKEN_SAFETY_MARGIN_MS = 5 * 60 * 1000; // 5-minute safety margin before expiry
export const MAX_RETRY_ATTEMPTS = 5;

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

export interface BulkSyncProgress {
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: boolean;
}

interface RuntimeOutboxEntry {
  reminderId: string;
  uid: string;
  operation: QueueOperationKind;
  action: Exclude<CalendarSyncAction, 'skip'>;
  calendarId: string;
  eventId?: string;
  reminder?: Reminder;
  enqueuedAt: number;
  attempts: number;
  nextAttemptAt: number;
  version?: number;
}

// Strictly in-memory OAuth token state (NEVER stored in Firestore, localStorage, sessionStorage, logs, or backups)
let memoryAccessToken: string | null = null;
let memoryTokenExpiresAt = 0;
let memoryAccountEmail: string | null = null;

// Sync engine runtime state
let currentSettings: UserSettings | null = null;
let currentUid: string | null = null;
let latestRemindersMap = new Map<string, Reminder>();
let metaPersister: SyncMetaPersister | null = null;
let fetchFn: typeof fetch = (...args) => globalThis.fetch(...args);
let sleepFn: (ms: number) => Promise<void> = (ms) =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));

const outbox = new Map<string, RuntimeOutboxEntry>();
let processingQueue = false;
let activeQueuePromise: Promise<void> | null = null;
let retryTimerId: ReturnType<typeof setTimeout> | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let hydratedQueueUid: string | null = null;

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

/**
 * Derives the unified persistent sync status surfaced in the app header:
 * Synced | Syncing | Needs reconnect | Offline
 */
export function deriveGlobalSyncStatus(
  syncState: CalendarSyncState,
  isOnline: boolean
): GlobalSyncStatus {
  if (!isOnline) return 'offline';
  if (syncState.isSyncing || syncState.status === 'connecting') return 'syncing';
  if (
    syncState.status === 'needs_reconnect' ||
    syncState.status === 'not_connected' ||
    syncState.status === 'error'
  ) {
    return 'needs_reconnect';
  }
  if (syncState.pendingCount > 0) return 'syncing';
  return 'synced';
}

export function subscribeCalendarSyncState(
  listener: (next: CalendarSyncState) => void
): () => void {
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
    latestRemindersMap = new Map(opts.reminders.map((r) => [r.id, r]));
    // Refresh in-memory reminder payloads for queued entries so sync always pushes latest state
    for (const [id, entry] of outbox.entries()) {
      const fresh = latestRemindersMap.get(id);
      if (fresh) {
        entry.reminder = fresh;
      }
    }
    const failedCount = opts.reminders.filter((r) => r.googleSyncStatus === 'error').length;
    if (failedCount !== state.failedCount) {
      emitState({ failedCount });
    }
  }
}

function getCalendarId(settingsOverride?: Pick<UserSettings, 'googleCalendarId'> | null): string {
  const id = (settingsOverride ?? currentSettings)?.googleCalendarId?.trim();
  return id && id.length > 0 ? id : 'primary';
}

/**
 * Checks whether the in-memory access token exists and has at least TOKEN_SAFETY_MARGIN_MS (5 min)
 * remaining before expiry.
 */
export function isTokenValid(nowMs: number = Date.now()): boolean {
  return Boolean(memoryAccessToken && nowMs < memoryTokenExpiresAt - TOKEN_SAFETY_MARGIN_MS);
}

export function hasActiveCalendarToken(): boolean {
  return isTokenValid();
}

export function getTokenExpiresAt(): number {
  return memoryTokenExpiresAt;
}

function clearMemoryToken(): void {
  memoryAccessToken = null;
  memoryTokenExpiresAt = 0;
}

/**
 * Single shared token gate used by EVERY Google Calendar API call.
 * Checks online status and 5-minute expiry safety margin without ever triggering
 * unsolicited background popups (which browsers block).
 */
export async function ensureValidToken(): Promise<
  | { ok: true; token: string }
  | { ok: false; reason: 'offline' | 'needs_reconnect' | 'not_connected'; message: string }
> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      reason: 'offline',
      message: 'Offline — changes are safely queued and will sync automatically when back online.',
    };
  }

  if (isTokenValid() && memoryAccessToken) {
    return { ok: true, token: memoryAccessToken };
  }

  // Token missing or within 5-minute expiry safety margin
  const hadToken = Boolean(memoryAccessToken);
  clearMemoryToken();
  const nextStatus: CalendarConnectionStatus =
    state.hasEverConnected || hadToken || Boolean(auth.currentUser)
      ? 'needs_reconnect'
      : 'not_connected';

  emitState({
    status: nextStatus,
    isSyncing: false,
  });

  return {
    ok: false,
    reason: nextStatus === 'needs_reconnect' ? 'needs_reconnect' : 'not_connected',
    message: 'Google Calendar session expired or disconnected. Click Reconnect to resume syncing.',
  };
}

function sanitizeSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Calendar sync failed');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]')
    .replace(/ya29\.[A-Za-z0-9._\-]+/gi, '[redacted]')
    .slice(0, 200);
}

/**
 * Verifies the access token carries the `calendar.events` scope via a minimal read request.
 */
async function verifyCalendarScope(
  token: string
): Promise<'granted' | 'denied' | 'unauthorized' | 'error'> {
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

  emitState({
    status: 'connecting',
    accountEmail: email ?? memoryAccountEmail,
    lastError: null,
  });

  const check = await verifyCalendarScope(token);
  if (check === 'granted') {
    memoryAccessToken = token;
    const lifetimeMs = expiresInSeconds
      ? Math.max(6 * 60, expiresInSeconds) * 1000
      : TOKEN_DEFAULT_LIFETIME_MS;
    memoryTokenExpiresAt = Date.now() + lifetimeMs;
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
        // Ignore broadcast errors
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
 * Marks Google Calendar as needing a user-initiated reconnect (e.g., after page reload
 * when Firebase Auth persists but the in-memory OAuth access token does not).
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
 * User-gesture connect / reconnect flow using Firebase reauthentication with Calendar scope.
 * Uses redirect on mobile/standalone environments and popup on desktop/iframe environments.
 */
export async function connectGoogleCalendarWithPopup(user?: User | null): Promise<{
  connected: boolean;
  message: string;
}> {
  const inApp = detectInAppBrowser();
  if (inApp.isInApp) {
    const msg = `Google Sign-In is blocked inside ${inApp.appName || 'this in-app browser'}. Open MyReminder in Chrome or Safari to connect Google Calendar.`;
    emitState({ status: 'needs_reconnect', lastError: msg });
    return { connected: false, message: msg };
  }

  const targetUser = user ?? auth.currentUser;
  if (!targetUser) {
    return { connected: false, message: 'Sign in with Google first.' };
  }

  emitState({ status: 'connecting', accountEmail: targetUser.email, lastError: null });

  try {
    if (shouldPreferRedirectAuth()) {
      await reauthenticateWithRedirect(targetUser, googleAuthProvider);
      return { connected: false, message: 'Redirecting to Google to reconnect Calendar...' };
    }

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
      message:
        'Google Calendar permission was not granted. Check the Calendar access box when signing in.',
    };
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      emitState({
        status: state.hasEverConnected ? 'needs_reconnect' : 'not_connected',
        lastError: 'Google Calendar connection was cancelled.',
      });
      return {
        connected: false,
        message: 'Popup was closed before completing Google Calendar connection.',
      };
    }
    if (code === 'auth/popup-blocked') {
      if (!isEmbeddedIframe()) {
        try {
          await reauthenticateWithRedirect(targetUser, googleAuthProvider);
          return { connected: false, message: 'Redirecting to Google to reconnect Calendar...' };
        } catch {
          // Fall through to popup blocked message
        }
      }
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
  const uid = currentUid;
  clearMemoryToken();
  outbox.clear();
  hydratedQueueUid = null;
  void clearSyncQueue(uid ?? undefined);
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
  latestRemindersMap.clear();
  outbox.clear();
  hydratedQueueUid = null;
  void clearSyncQueue();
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

export interface CalendarApiCallResult {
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

const RETRYABLE_403_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'dailyLimitExceeded',
  'backendError',
]);

async function classifyHttpFailure(res: Response): Promise<CalendarApiCallResult> {
  const { reason, message } = await parseErrorReason(res);
  if (res.status === 401) {
    return {
      ok: false,
      status: 401,
      unauthorized: true,
      errorMessage: 'Session expired — reconnect Google Calendar',
    };
  }
  if (res.status === 403 && RETRYABLE_403_REASONS.has(reason)) {
    return {
      ok: false,
      status: 403,
      retryable: true,
      retryAfterHeader: res.headers.get('Retry-After'),
      errorMessage: `Google Calendar rate/quota limit (${reason})`,
    };
  }
  if (
    res.status === 403 &&
    (reason === 'insufficientPermissions' || reason === 'forbidden' || reason === 'authError')
  ) {
    return {
      ok: false,
      status: 403,
      insufficientScope: true,
      errorMessage: 'Calendar permission missing',
    };
  }
  if (res.status === 429 || res.status >= 500) {
    return {
      ok: false,
      status: res.status,
      retryable: true,
      retryAfterHeader: res.headers.get('Retry-After'),
      errorMessage: `Temporary Google Calendar error (${res.status})`,
    };
  }
  return { ok: false, status: res.status, errorMessage: sanitizeSyncError(message) };
}

/**
 * Single wrapped HTTP client for Google Calendar API v3 calls with automatic
 * exponential backoff + jitter (up to MAX_RETRY_ATTEMPTS = 5) for 403 rate/quota, 429, and 5xx.
 */
async function calendarFetchWithRetries(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch = fetchFn,
  maxRetries: number = MAX_RETRY_ATTEMPTS,
  signal?: AbortSignal
): Promise<Response> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Calendar sync cancelled', 'AbortError');
    }
    const res = await fetcher(url, { ...init, signal });
    const shouldRetry =
      res.status === 429 ||
      res.status >= 500 ||
      (res.status === 403 && RETRYABLE_403_REASONS.has((await parseErrorReason(res.clone())).reason));

    if (!shouldRetry || attempt >= maxRetries) {
      return res;
    }

    attempt++;
    const delayMs = computeBackoffDelayMs(attempt, res.headers.get('Retry-After'));
    await sleepFn(delayMs);
  }
}

/**
 * Helper for 409 Conflict recovery on insert:
 * 1. Tries PATCH with `status: 'confirmed'` (updates active event or restores cancelled event).
 * 2. If Google rejects the old ID (e.g., permanently deleted / 403 / 404 / 410 / 409),
 *    retries POST with deterministic version-suffixed IDs (`_v2`..`_v5`).
 */
async function recoverInsertConflict(opts: {
  calendarId: string;
  reminder: Reminder;
  settings: Pick<
    UserSettings,
    'timezone' | 'googleCalendarId' | 'googleCalendarRemindersEnabled' | 'recreateDeletedEvents'
  >;
  headers: Record<string, string>;
  conflictingEventId: string;
  fetcher: typeof fetch;
  signal?: AbortSignal;
}): Promise<CalendarApiCallResult> {
  const basePayload = buildGoogleCalendarEvent(opts.reminder, opts.settings, opts.conflictingEventId);
  const { id: _id, ...restorePatchBody } = basePayload;

  // Attempt 1: Update or restore cancelled event in-place
  const patchRes = await opts.fetcher(
    `${CALENDAR_API_BASE}/calendars/${opts.calendarId}/events/${encodeURIComponent(opts.conflictingEventId)}`,
    {
      method: 'PATCH',
      headers: opts.headers,
      body: JSON.stringify({ ...restorePatchBody, status: 'confirmed' }),
      signal: opts.signal,
    }
  );
  if (patchRes.ok) {
    return { ok: true, status: patchRes.status, eventId: opts.conflictingEventId };
  }

  // If unauthorized or retryable limit, bubble up immediately
  if (patchRes.status === 401 || patchRes.status === 429 || patchRes.status >= 500) {
    return classifyHttpFailure(patchRes);
  }

  // Attempt 2: Generate deterministic version-suffixed event IDs (_v2.._v5)
  for (let version = 2; version <= 5; version++) {
    const versionedId = deriveGoogleEventId(opts.reminder.id, version);
    const versionedPayload = buildGoogleCalendarEvent(opts.reminder, opts.settings, versionedId);
    const insertRes = await opts.fetcher(
      `${CALENDAR_API_BASE}/calendars/${opts.calendarId}/events`,
      {
        method: 'POST',
        headers: opts.headers,
        body: JSON.stringify(versionedPayload),
        signal: opts.signal,
      }
    );
    if (insertRes.ok) {
      return { ok: true, status: insertRes.status, eventId: versionedId };
    }
    if (insertRes.status !== 409) {
      return classifyHttpFailure(insertRes);
    }
  }

  return {
    ok: false,
    status: 409,
    errorMessage: 'Unable to resolve Google Calendar event ID conflict after multiple versions.',
  };
}

/**
 * Executes a single Calendar REST operation (upsert, patch, or delete) using the supplied token.
 * Handles 401, 403 (rate/quota vs scope), 404/410 recreate, 409 conflict/restore/versioned ID, 429, and 5xx.
 * Exported for unit testing with mocked fetch.
 */
export async function executeCalendarOperation(opts: {
  action: Exclude<CalendarSyncAction, 'skip'>;
  reminderId: string;
  reminder?: Reminder;
  eventIdOverride?: string;
  settings: Pick<
    UserSettings,
    'timezone' | 'googleCalendarId' | 'googleCalendarRemindersEnabled' | 'recreateDeletedEvents'
  >;
  token: string;
  customFetch?: typeof fetch;
  enableInternalRetries?: boolean;
  signal?: AbortSignal;
}): Promise<CalendarApiCallResult> {
  const rawFetcher = opts.customFetch ?? fetchFn;
  const fetcher: typeof fetch = opts.enableInternalRetries
    ? (input, init) =>
        calendarFetchWithRetries(
          String(input),
          init ?? {},
          rawFetcher,
          MAX_RETRY_ATTEMPTS,
          opts.signal
        )
    : rawFetcher;

  const calendarId = encodeURIComponent(opts.settings.googleCalendarId?.trim() || 'primary');
  const eventId =
    opts.eventIdOverride || opts.reminder?.googleEventId || deriveGoogleEventId(opts.reminderId);
  const encodedEventId = encodeURIComponent(eventId);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    'Content-Type': 'application/json',
  };

  try {
    if (opts.action === 'delete') {
      const res = await fetcher(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodedEventId}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${opts.token}` },
          signal: opts.signal,
        }
      );
      if (res.ok || res.status === 204 || res.status === 404 || res.status === 410) {
        return { ok: true, status: res.status, eventId: '' };
      }
      return classifyHttpFailure(res);
    }

    if (!opts.reminder) {
      return { ok: false, status: 400, errorMessage: 'Missing reminder payload' };
    }

    const payload = buildGoogleCalendarEvent(opts.reminder, opts.settings, eventId);
    const { id: _payloadId, ...patchBody } = payload;

    if (opts.action === 'upsert') {
      const insertRes = await fetcher(`${CALENDAR_API_BASE}/calendars/${calendarId}/events`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: opts.signal,
      });
      if (insertRes.ok) {
        return { ok: true, status: insertRes.status, eventId: payload.id };
      }
      if (insertRes.status === 409) {
        return recoverInsertConflict({
          calendarId,
          reminder: opts.reminder,
          settings: opts.settings,
          headers,
          conflictingEventId: payload.id,
          fetcher,
          signal: opts.signal,
        });
      }
      return classifyHttpFailure(insertRes);
    }

    // action === 'patch'
    const patchRes = await fetcher(
      `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodedEventId}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ ...patchBody, status: 'confirmed' }),
        signal: opts.signal,
      }
    );
    if (patchRes.ok) {
      return { ok: true, status: patchRes.status, eventId };
    }
    if (patchRes.status === 404 || patchRes.status === 410) {
      if (opts.settings.recreateDeletedEvents !== false) {
        // Event was deleted on Google Calendar — recreate cleanly (use deterministic _v2 on 410)
        const nextId =
          patchRes.status === 410 ? deriveGoogleEventId(opts.reminder.id, 2) : payload.id;
        const recreatePayload = buildGoogleCalendarEvent(opts.reminder, opts.settings, nextId);
        const insertRes = await fetcher(`${CALENDAR_API_BASE}/calendars/${calendarId}/events`, {
          method: 'POST',
          headers,
          body: JSON.stringify(recreatePayload),
          signal: opts.signal,
        });
        if (insertRes.ok) {
          return { ok: true, status: insertRes.status, eventId: recreatePayload.id };
        }
        if (insertRes.status === 409) {
          return recoverInsertConflict({
            calendarId,
            reminder: opts.reminder,
            settings: opts.settings,
            headers,
            conflictingEventId: recreatePayload.id,
            fetcher,
            signal: opts.signal,
          });
        }
        return classifyHttpFailure(insertRes);
      }
      return { ok: true, status: patchRes.status, eventId: '' };
    }
    return classifyHttpFailure(patchRes);
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      return { ok: false, status: 0, retryable: false, errorMessage: 'Cancelled by user' };
    }
    return {
      ok: false,
      status: 0,
      retryable: true,
      errorMessage: sanitizeSyncError(err),
    };
  }
}

async function persistMetaSafe(
  uid: string,
  reminderId: string,
  meta: ReminderSyncMetaUpdate
): Promise<void> {
  if (!metaPersister) return;
  try {
    await metaPersister(uid, reminderId, meta);
  } catch {
    // Do not break UI or queue if Firestore doc was deleted concurrently
  }
}

async function runLocked(work: () => Promise<void>): Promise<void> {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          locks?: { request: (name: string, cb: () => Promise<void>) => Promise<void> };
        })
      : null;
  if (nav?.locks?.request) {
    await nav.locks.request('myreminder-gcal-sync', work);
    return;
  }
  await work();
}

function mapQueueOpToAction(
  op: QueueOperationKind,
  reminder?: Reminder
): Exclude<CalendarSyncAction, 'skip'> {
  if (op === 'delete') return 'delete';
  if (op === 'create') return 'upsert';
  return reminder?.googleEventId ? 'patch' : 'upsert';
}

function getNextReadyOutboxEntry(nowMs: number): RuntimeOutboxEntry | undefined {
  // Strictly FIFO order by enqueuedAt ascending
  const sorted = Array.from(outbox.values()).sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  return sorted.find((item) => item.nextAttemptAt <= nowMs);
}

export function processOutboxQueue(): Promise<void> {
  if (activeQueuePromise) return activeQueuePromise;
  if (processingQueue || outbox.size === 0) return Promise.resolve();

  processingQueue = true;

  const runPromise = (async () => {
    try {
      const tokenCheck = await ensureValidToken();
      if (!tokenCheck.ok) {
        emitState({ isSyncing: false });
        return;
      }

      emitState({ isSyncing: true });

      await runLocked(async () => {
        while (outbox.size > 0) {
          const gate = await ensureValidToken();
          if (!gate.ok) {
            break;
          }

          const now = Date.now();
          const readyEntry = getNextReadyOutboxEntry(now);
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

          const settings = currentSettings;
          if (!settings) break;

          // Always resolve latest reminder snapshot if available
          const liveReminder = latestRemindersMap.get(readyEntry.reminderId) ?? readyEntry.reminder;
          const action = mapQueueOpToAction(readyEntry.operation, liveReminder);

          const result = await executeCalendarOperation({
            action,
            reminderId: readyEntry.reminderId,
            reminder: liveReminder,
            eventIdOverride: readyEntry.eventId || liveReminder?.googleEventId,
            settings,
            token: gate.token,
          });

          if (result.ok) {
            outbox.delete(readyEntry.reminderId);
            await removeSyncOperation(readyEntry.reminderId);
            const syncedAt = new Date().toISOString();
            if (action !== 'delete') {
              await persistMetaSafe(readyEntry.uid, readyEntry.reminderId, {
                googleEventId: result.eventId ?? deriveGoogleEventId(readyEntry.reminderId),
                googleSyncedAt: syncedAt,
                googleSyncStatus: 'synced',
                googleSyncError: '',
              });
            } else if (liveReminder && liveReminder.status !== 'cancelled') {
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
            // Keep operation queued for automatic retry after reconnect!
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
            await updateSyncOperationRetry(
              readyEntry.reminderId,
              nextAttempts,
              readyEntry.nextAttemptAt
            );
            await sleepFn(Math.min(delayMs, 2500));
            continue;
          }

          // Permanent failure or retries exhausted
          outbox.delete(readyEntry.reminderId);
          await removeSyncOperation(readyEntry.reminderId);
          const errMsg = sanitizeSyncError(result.errorMessage);
          if (action !== 'delete') {
            await persistMetaSafe(readyEntry.uid, readyEntry.reminderId, {
              googleEventId: liveReminder?.googleEventId || '',
              googleSyncedAt: liveReminder?.googleSyncedAt || '',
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
 * Enqueues a reminder for Google Calendar sync, collapsing redundant operations
 * (`create + update -> create`, `create + delete -> no-op`) and persisting to IndexedDB.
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

  latestRemindersMap.set(reminder.id, reminder);

  const incomingOp: QueueOperationKind =
    action === 'delete'
      ? 'delete'
      : trigger === 'create' && !reminder.googleEventId
        ? 'create'
        : 'update';

  const calendarId = getCalendarId(settings);
  const existing = outbox.get(reminder.id);
  const existingAsQueueItem: SyncQueueItem | undefined = existing
    ? {
        reminderId: existing.reminderId,
        uid: existing.uid,
        operation: existing.operation,
        calendarId: existing.calendarId,
        eventId: existing.eventId,
        enqueuedAt: existing.enqueuedAt,
        updatedAt: existing.enqueuedAt,
        attempts: existing.attempts,
        nextAttemptAt: existing.nextAttemptAt,
        version: existing.version,
      }
    : undefined;

  const collapsed = collapseQueueOperation(existingAsQueueItem, {
    reminderId: reminder.id,
    uid: reminder.ownerId,
    operation: incomingOp,
    calendarId,
    eventId: reminder.googleEventId,
    version: reminder.version,
  });

  if (!collapsed) {
    outbox.delete(reminder.id);
    void removeSyncOperation(reminder.id);
    emitState();
    return;
  }

  outbox.set(reminder.id, {
    reminderId: collapsed.reminderId,
    uid: collapsed.uid,
    operation: collapsed.operation,
    action: mapQueueOpToAction(collapsed.operation, reminder),
    calendarId: collapsed.calendarId,
    eventId: collapsed.eventId,
    reminder,
    enqueuedAt: collapsed.enqueuedAt,
    attempts: 0,
    nextAttemptAt: collapsed.nextAttemptAt,
    version: collapsed.version,
  });

  void enqueueSyncOperation({
    reminderId: reminder.id,
    uid: reminder.ownerId,
    operation: incomingOp,
    calendarId,
    eventId: reminder.googleEventId,
    version: reminder.version,
  });

  emitState();

  const targetEventId = reminder.googleEventId || deriveGoogleEventId(reminder.id);
  const needsMetaUpdate =
    collapsed.operation !== 'delete' &&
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
 * Enqueues deletion of a reminder's Google Calendar event (collapses `create + delete -> nothing`).
 */
export function enqueueReminderCalendarDelete(
  uid: string,
  reminderId: string,
  settingsOverride?: UserSettings | null,
  knownEventId?: string
): void {
  const settings = settingsOverride ?? currentSettings;
  if (settings?.googleCalendarSyncEnabled === false) return;

  const calendarId = getCalendarId(settings);
  const existing = outbox.get(reminderId);
  const existingAsQueueItem: SyncQueueItem | undefined = existing
    ? {
        reminderId: existing.reminderId,
        uid: existing.uid,
        operation: existing.operation,
        calendarId: existing.calendarId,
        eventId: existing.eventId,
        enqueuedAt: existing.enqueuedAt,
        updatedAt: existing.enqueuedAt,
        attempts: existing.attempts,
        nextAttemptAt: existing.nextAttemptAt,
        version: existing.version,
      }
    : undefined;

  const collapsed = collapseQueueOperation(existingAsQueueItem, {
    reminderId,
    uid,
    operation: 'delete',
    calendarId,
    eventId: knownEventId ?? existing?.eventId ?? latestRemindersMap.get(reminderId)?.googleEventId,
  });

  latestRemindersMap.delete(reminderId);

  if (!collapsed) {
    outbox.delete(reminderId);
    void removeSyncOperation(reminderId);
    emitState();
    return;
  }

  outbox.set(reminderId, {
    reminderId,
    uid,
    operation: 'delete',
    action: 'delete',
    calendarId,
    eventId: collapsed.eventId,
    enqueuedAt: collapsed.enqueuedAt,
    attempts: 0,
    nextAttemptAt: collapsed.nextAttemptAt,
  });

  void enqueueSyncOperation({
    reminderId,
    uid,
    operation: 'delete',
    calendarId,
    eventId: collapsed.eventId,
  });

  emitState();
  if (isTokenValid()) {
    void processOutboxQueue();
  }
}

/**
 * Throttled, cancellable bulk sync for backup restore / manual sync operations.
 */
export async function syncRemindersBatched(
  reminders: Reminder[],
  settings: UserSettings,
  options?: {
    delayBetweenMs?: number;
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }
): Promise<BulkSyncProgress> {
  const eligible = reminders.filter(
    (r) => r.status !== 'cancelled' && r.addToGoogleCalendar !== false
  );
  const progress: BulkSyncProgress = {
    completed: 0,
    total: eligible.length,
    succeeded: 0,
    failed: 0,
    cancelled: false,
  };

  if (settings.googleCalendarSyncEnabled === false || eligible.length === 0) {
    options?.onProgress?.({ ...progress });
    return progress;
  }

  const gate = await ensureValidToken();
  if (!gate.ok) {
    // Queue all eligible items safely in IndexedDB so they sync right after reconnect
    for (const rem of eligible) {
      enqueueReminderCalendarSync('restore', rem, settings);
    }
    progress.failed = eligible.length;
    options?.onProgress?.({ ...progress });
    return progress;
  }

  const delayMs = Math.max(0, options?.delayBetweenMs ?? 150);
  emitState({ isSyncing: true, lastError: null });

  try {
    for (const rem of eligible) {
      if (options?.signal?.aborted) {
        progress.cancelled = true;
        break;
      }

      const tokenGate = await ensureValidToken();
      if (!tokenGate.ok) {
        enqueueReminderCalendarSync('restore', rem, settings);
        progress.failed++;
        progress.completed++;
        options?.onProgress?.({ ...progress });
        continue;
      }

      const action: Exclude<CalendarSyncAction, 'skip'> = rem.googleEventId ? 'patch' : 'upsert';
      const result = await executeCalendarOperation({
        action,
        reminderId: rem.id,
        reminder: rem,
        settings,
        token: tokenGate.token,
        enableInternalRetries: true,
        signal: options?.signal,
      });

      const syncedAt = new Date().toISOString();
      if (result.ok) {
        progress.succeeded++;
        await persistMetaSafe(rem.ownerId, rem.id, {
          googleEventId: result.eventId ?? deriveGoogleEventId(rem.id),
          googleSyncedAt: syncedAt,
          googleSyncStatus: 'synced',
          googleSyncError: '',
        });
        emitState({ status: 'connected', lastSyncAt: syncedAt });
      } else if (result.unauthorized) {
        clearMemoryToken();
        enqueueReminderCalendarSync('restore', rem, settings);
        progress.failed++;
        emitState({ status: 'needs_reconnect', lastError: result.errorMessage ?? null });
      } else {
        progress.failed++;
        await persistMetaSafe(rem.ownerId, rem.id, {
          googleEventId: rem.googleEventId || '',
          googleSyncedAt: rem.googleSyncedAt || '',
          googleSyncStatus: 'error',
          googleSyncError: sanitizeSyncError(result.errorMessage),
        });
      }

      progress.completed++;
      options?.onProgress?.({ ...progress });

      if (delayMs > 0 && progress.completed < progress.total && !options?.signal?.aborted) {
        await sleepFn(delayMs);
      }
    }
  } finally {
    emitState({ isSyncing: false });
  }

  return progress;
}

/**
 * Backfills all unsynced active reminders (and replays pending queue items).
 */
export async function syncAllRemindersToCalendar(
  reminders: Reminder[],
  settings: UserSettings,
  options?: {
    onlyPendingOrFailed?: boolean;
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }
): Promise<{ queued: number; synced?: number; failed?: number }> {
  if (settings.googleCalendarSyncEnabled === false) {
    return { queued: 0 };
  }

  const targets = reminders.filter((rem) => {
    if (rem.status === 'cancelled') return false;
    if (rem.addToGoogleCalendar === false) return Boolean(rem.googleEventId);
    if (options?.onlyPendingOrFailed) {
      return (
        rem.googleSyncStatus === 'error' ||
        rem.googleSyncStatus === 'pending' ||
        !rem.googleEventId
      );
    }
    return true;
  });

  if (options?.onProgress || options?.signal) {
    const res = await syncRemindersBatched(targets, settings, {
      onProgress: options.onProgress,
      signal: options.signal,
    });
    return { queued: targets.length, synced: res.succeeded, failed: res.failed };
  }

  let queued = 0;
  for (const rem of targets) {
    enqueueReminderCalendarSync(rem.googleEventId ? 'update' : 'backfill', rem, settings);
    queued++;
  }

  await processOutboxQueue();
  return { queued };
}

/**
 * Idempotent "Resync all" reconciling Firestore reminders against Google Calendar by event ID.
 * Fetches existing MyReminder events on Google Calendar first so running Resync All twice
 * NEVER creates duplicates and automatically links or updates orphaned remote events.
 */
export async function resyncAllRemindersWithCalendar(
  uid: string,
  reminders: Reminder[],
  settings: UserSettings,
  options?: {
    onProgress?: (progress: BulkSyncProgress) => void;
    signal?: AbortSignal;
  }
): Promise<{
  ok: boolean;
  reconciled: number;
  created: number;
  updated: number;
  removed: number;
  failed: number;
  cancelled: boolean;
  message: string;
}> {
  if (settings.googleCalendarSyncEnabled === false) {
    return {
      ok: false,
      reconciled: 0,
      created: 0,
      updated: 0,
      removed: 0,
      failed: 0,
      cancelled: false,
      message: 'Enable Google Calendar sync first.',
    };
  }

  const gate = await ensureValidToken();
  if (!gate.ok) {
    return {
      ok: false,
      reconciled: 0,
      created: 0,
      updated: 0,
      removed: 0,
      failed: 0,
      cancelled: false,
      message: gate.message,
    };
  }

  const calendarId = encodeURIComponent(getCalendarId(settings));
  emitState({ isSyncing: true, lastError: null });

  try {
    // Step 1: Index all existing MyReminder events on Google Calendar by myReminderId and eventId
    const remoteByReminderId = new Map<string, string>();
    const remoteByEventId = new Map<string, { id: string; status?: string; reminderId?: string }>();
    let pageToken: string | undefined;

    do {
      if (options?.signal?.aborted) {
        return {
          ok: false,
          reconciled: 0,
          created: 0,
          updated: 0,
          removed: 0,
          failed: 0,
          cancelled: true,
          message: 'Resync cancelled.',
        };
      }

      const params = new URLSearchParams();
      params.append('privateExtendedProperty', 'source=myreminder');
      params.append('privateExtendedProperty', `ownerUid=${uid}`);
      params.append('maxResults', '250');
      params.append('showDeleted', 'false');
      params.append('fields', 'nextPageToken,items(id,status,extendedProperties)');
      if (pageToken) params.append('pageToken', pageToken);

      const listRes = await calendarFetchWithRetries(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events?${params.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${gate.token}` },
        },
        fetchFn,
        MAX_RETRY_ATTEMPTS,
        options?.signal
      );

      if (listRes.status === 401) {
        clearMemoryToken();
        emitState({ status: 'needs_reconnect', isSyncing: false });
        return {
          ok: false,
          reconciled: 0,
          created: 0,
          updated: 0,
          removed: 0,
          failed: 0,
          cancelled: false,
          message: 'Google Calendar session expired. Please reconnect.',
        };
      }

      if (!listRes.ok) {
        const { message } = await parseErrorReason(listRes);
        const clean = sanitizeSyncError(message);
        emitState({ isSyncing: false, lastError: clean });
        return {
          ok: false,
          reconciled: 0,
          created: 0,
          updated: 0,
          removed: 0,
          failed: 1,
          cancelled: false,
          message: clean,
        };
      }

      const data = (await listRes.json()) as {
        nextPageToken?: string;
        items?: Array<{
          id?: string;
          status?: string;
          extendedProperties?: { private?: { myReminderId?: string } };
        }>;
      };

      for (const item of data.items ?? []) {
        if (!item.id || item.status === 'cancelled') continue;
        const rId = item.extendedProperties?.private?.myReminderId;
        remoteByEventId.set(item.id, { id: item.id, status: item.status, reminderId: rId });
        if (rId) {
          remoteByReminderId.set(rId, item.id);
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    // Step 2: Reconcile each local reminder with remote index
    const activeTargets = reminders.filter(
      (r) => r.status !== 'cancelled' && r.addToGoogleCalendar !== false
    );
    const localIds = new Set(activeTargets.map((r) => r.id));

    // Any remote MyReminder event whose local reminder was deleted/cancelled/opted-out
    const orphanEventIds: string[] = [];
    for (const [evId, meta] of remoteByEventId.entries()) {
      if (meta.reminderId && !localIds.has(meta.reminderId)) {
        orphanEventIds.push(evId);
      }
    }

    const total = activeTargets.length + orphanEventIds.length;
    let completed = 0;
    let created = 0;
    let updated = 0;
    let removed = 0;
    let failed = 0;
    let cancelled = false;

    for (const rem of activeTargets) {
      if (options?.signal?.aborted) {
        cancelled = true;
        break;
      }

      const existingRemoteId =
        (rem.googleEventId && remoteByEventId.has(rem.googleEventId) ? rem.googleEventId : undefined) ||
        remoteByReminderId.get(rem.id);

      const action: Exclude<CalendarSyncAction, 'skip'> = existingRemoteId ? 'patch' : 'upsert';
      const targetEventId = existingRemoteId || rem.googleEventId || deriveGoogleEventId(rem.id);

      const result = await executeCalendarOperation({
        action,
        reminderId: rem.id,
        reminder: rem,
        eventIdOverride: targetEventId,
        settings,
        token: gate.token,
        enableInternalRetries: true,
        signal: options?.signal,
      });

      const syncedAt = new Date().toISOString();
      if (result.ok) {
        if (action === 'patch') updated++;
        else created++;
        outbox.delete(rem.id);
        await removeSyncOperation(rem.id);
        await persistMetaSafe(uid, rem.id, {
          googleEventId: result.eventId || targetEventId,
          googleSyncedAt: syncedAt,
          googleSyncStatus: 'synced',
          googleSyncError: '',
        });
      } else {
        failed++;
        await persistMetaSafe(uid, rem.id, {
          googleEventId: rem.googleEventId || '',
          googleSyncedAt: rem.googleSyncedAt || '',
          googleSyncStatus: 'error',
          googleSyncError: sanitizeSyncError(result.errorMessage),
        });
      }

      completed++;
      options?.onProgress?.({
        completed,
        total,
        succeeded: created + updated + removed,
        failed,
        cancelled: false,
      });
      if (completed < total) {
        await sleepFn(120);
      }
    }

    for (const orphanEventId of orphanEventIds) {
      if (options?.signal?.aborted) {
        cancelled = true;
        break;
      }
      const delResult = await executeCalendarOperation({
        action: 'delete',
        reminderId: orphanEventId,
        eventIdOverride: orphanEventId,
        settings,
        token: gate.token,
        enableInternalRetries: true,
        signal: options?.signal,
      });
      if (delResult.ok) removed++;
      else failed++;
      completed++;
      options?.onProgress?.({
        completed,
        total,
        succeeded: created + updated + removed,
        failed,
        cancelled: false,
      });
    }

    const syncedAt = new Date().toISOString();
    emitState({
      status: 'connected',
      isSyncing: false,
      lastSyncAt: syncedAt,
      lastError: failed > 0 ? `${failed} reminder(s) could not be reconciled.` : null,
    });

    return {
      ok: failed === 0 && !cancelled,
      reconciled: created + updated + removed,
      created,
      updated,
      removed,
      failed,
      cancelled,
      message: cancelled
        ? `Resync cancelled after ${created + updated} reminder(s).`
        : `Reconciled ${created + updated} reminder(s) (${created} created, ${updated} updated${removed > 0 ? `, ${removed} stale removed` : ''}${failed > 0 ? `, ${failed} failed` : ''}).`,
    };
  } catch (err) {
    const clean = sanitizeSyncError(err);
    emitState({ isSyncing: false, lastError: clean });
    return {
      ok: false,
      reconciled: 0,
      created: 0,
      updated: 0,
      removed: 0,
      failed: 1,
      cancelled: false,
      message: clean,
    };
  }
}

function getSyncCursorKey(uid: string, calendarId: string): string {
  return `${SYNC_CURSOR_STORAGE_PREFIX}${uid}_${calendarId}`;
}

function readSyncCursor(uid: string, calendarId: string): { syncToken?: string; updatedMin?: string } {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getSyncCursorKey(uid, calendarId));
    if (!raw) return {};
    return JSON.parse(raw) as { syncToken?: string; updatedMin?: string };
  } catch {
    return {};
  }
}

function saveSyncCursor(
  uid: string,
  calendarId: string,
  cursor: { syncToken?: string; updatedMin?: string }
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getSyncCursorKey(uid, calendarId), JSON.stringify(cursor));
  } catch {
    // Ignore storage failures
  }
}

function clearSyncCursor(uid: string, calendarId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getSyncCursorKey(uid, calendarId));
  } catch {
    // Ignore
  }
}

/**
 * Strips MyReminder display prefixes/amount suffixes from a Google Calendar summary
 * to compare against the local reminder title cleanly.
 */
export function normalizePulledCalendarSummary(summary: string): string {
  let clean = summary.trim();
  clean = clean.replace(/^✅\s*/, '').replace(/^💳\s*/, '').trim();
  const dashIdx = clean.lastIndexOf(' — ');
  if (dashIdx > 0) {
    clean = clean.slice(0, dashIdx).trim();
  }
  return clean;
}

/**
 * Optional "Pull changes from Google Calendar" using events.list with syncToken / updatedMin.
 * Detects edits (title, dueDate, dueTime) or deletions made directly in Google Calendar
 * and returns a preview list so the user can decide whether to apply them to Firestore.
 */
export async function pullChangesFromGoogleCalendar(
  uid: string,
  reminders: Reminder[],
  settings: UserSettings
): Promise<{
  ok: boolean;
  changes: CalendarPullChange[];
  message: string;
}> {
  const gate = await ensureValidToken();
  if (!gate.ok) {
    return { ok: false, changes: [], message: gate.message };
  }

  const rawCalendarId = getCalendarId(settings);
  const encodedCalendarId = encodeURIComponent(rawCalendarId);
  const byReminderId = new Map(reminders.map((r) => [r.id, r]));
  const byEventId = new Map(
    reminders.filter((r) => r.googleEventId).map((r) => [r.googleEventId as string, r])
  );
  const fallbackTz = resolveSafeTimezone(settings.timezone);

  emitState({ isSyncing: true, lastError: null });

  const fetchItems = async (useStoredCursor: boolean) => {
    const items: Array<{
      id?: string;
      status?: string;
      summary?: string;
      updated?: string;
      start?: { dateTime?: string; date?: string; timeZone?: string };
      extendedProperties?: { private?: { myReminderId?: string; source?: string; ownerUid?: string } };
    }> = [];

    const cursor = useStoredCursor ? readSyncCursor(uid, rawCalendarId) : {};
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;

    do {
      const params = new URLSearchParams();
      params.append('showDeleted', 'true');
      params.append('maxResults', '250');

      if (cursor.syncToken && !pageToken) {
        // Google Calendar forbids privateExtendedProperty together with syncToken
        params.append('syncToken', cursor.syncToken);
      } else if (cursor.syncToken && pageToken) {
        params.append('syncToken', cursor.syncToken);
        params.append('pageToken', pageToken);
      } else {
        params.append('privateExtendedProperty', 'source=myreminder');
        params.append('privateExtendedProperty', `ownerUid=${uid}`);
        if (cursor.updatedMin) {
          params.append('updatedMin', cursor.updatedMin);
        }
        if (pageToken) {
          params.append('pageToken', pageToken);
        }
      }

      const res = await calendarFetchWithRetries(
        `${CALENDAR_API_BASE}/calendars/${encodedCalendarId}/events?${params.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${gate.token}` },
        },
        fetchFn
      );

      if (res.status === 410 && useStoredCursor && cursor.syncToken) {
        clearSyncCursor(uid, rawCalendarId);
        return null; // Signal caller to retry without stale syncToken
      }

      if (res.status === 401) {
        clearMemoryToken();
        emitState({ status: 'needs_reconnect', isSyncing: false });
        throw new Error('Google Calendar session expired. Please reconnect.');
      }

      if (!res.ok) {
        const { message } = await parseErrorReason(res);
        throw new Error(sanitizeSyncError(message));
      }

      const data = (await res.json()) as {
        nextPageToken?: string;
        nextSyncToken?: string;
        items?: typeof items;
      };
      if (Array.isArray(data.items)) {
        items.push(...data.items);
      }
      pageToken = data.nextPageToken;
      if (data.nextSyncToken) {
        nextSyncToken = data.nextSyncToken;
      }
    } while (pageToken);

    saveSyncCursor(uid, rawCalendarId, {
      syncToken: nextSyncToken,
      updatedMin: new Date().toISOString(),
    });
    return items;
  };

  try {
    let remoteItems = await fetchItems(true);
    if (remoteItems === null) {
      remoteItems = (await fetchItems(false)) ?? [];
    }

    const changes: CalendarPullChange[] = [];

    for (const ev of remoteItems) {
      if (!ev.id) continue;
      const privateProps = ev.extendedProperties?.private;
      const matched =
        (privateProps?.myReminderId ? byReminderId.get(privateProps.myReminderId) : undefined) ||
        byEventId.get(ev.id);

      if (!matched || matched.status === 'cancelled') continue;

      if (ev.status === 'cancelled') {
        changes.push({
          reminderId: matched.id,
          googleEventId: ev.id,
          changeType: 'deleted',
          currentTitle: matched.title,
          currentDueDate: matched.dueDate,
          currentDueTime: matched.dueTime,
          remoteUpdatedAt: ev.updated,
        });
        continue;
      }

      const parsedStart = parseGoogleEventStart(ev.start, matched.timezone || fallbackTz);
      const remoteTitle = ev.summary ? normalizePulledCalendarSummary(ev.summary) : matched.title;
      const titleChanged = Boolean(remoteTitle && remoteTitle !== matched.title);
      const dateChanged = Boolean(parsedStart && parsedStart.dueDate !== matched.dueDate);
      const timeChanged = Boolean(parsedStart && parsedStart.dueTime !== matched.dueTime);

      if (titleChanged || dateChanged || timeChanged) {
        changes.push({
          reminderId: matched.id,
          googleEventId: ev.id,
          changeType: 'updated',
          currentTitle: matched.title,
          remoteTitle,
          currentDueDate: matched.dueDate,
          remoteDueDate: parsedStart?.dueDate ?? matched.dueDate,
          currentDueTime: matched.dueTime,
          remoteDueTime: parsedStart?.dueTime ?? matched.dueTime,
          remoteUpdatedAt: ev.updated,
        });
      }
    }

    emitState({ isSyncing: false, lastSyncAt: new Date().toISOString(), lastError: null });
    return {
      ok: true,
      changes,
      message:
        changes.length === 0
          ? 'Google Calendar matches MyReminder — no external edits or deletions detected.'
          : `Found ${changes.length} change${changes.length === 1 ? '' : 's'} made in Google Calendar. Review and approve below.`,
    };
  } catch (err) {
    const clean = sanitizeSyncError(err);
    emitState({ isSyncing: false, lastError: clean });
    return { ok: false, changes: [], message: clean };
  }
}

/**
 * Rehydrates pending non-secret queue entries from IndexedDB across reloads/crashes
 * and enqueues any reminders marked `googleSyncStatus === 'pending'`.
 */
export function reconcilePendingCalendarSyncs(
  uid: string,
  reminders: Reminder[],
  settings: UserSettings
): void {
  if (settings.googleCalendarSyncEnabled === false) return;
  const byId = new Map(reminders.map((r) => [r.id, r]));
  latestRemindersMap = byId;

  const applyPendingReminders = () => {
    let mutated = false;
    for (const rem of reminders) {
      if (
        rem.status !== 'cancelled' &&
        rem.addToGoogleCalendar !== false &&
        rem.googleSyncStatus === 'pending'
      ) {
        const existing = outbox.get(rem.id);
        if (!existing) {
          const op: QueueOperationKind = rem.googleEventId ? 'update' : 'create';
          const now = Date.now();
          outbox.set(rem.id, {
            reminderId: rem.id,
            uid,
            operation: op,
            action: mapQueueOpToAction(op, rem),
            calendarId: getCalendarId(settings),
            eventId: rem.googleEventId,
            reminder: rem,
            enqueuedAt: now,
            attempts: 0,
            nextAttemptAt: now,
            version: rem.version,
          });
          mutated = true;
        } else if (existing.reminder !== rem) {
          existing.reminder = rem;
        }
      }
    }

    if (mutated) {
      emitState();
    }
    if (outbox.size > 0 && isTokenValid()) {
      void processOutboxQueue();
    }
  };

  applyPendingReminders();

  if (hydratedQueueUid !== uid) {
    hydratedQueueUid = uid;
    void getQueuedOperations(uid).then((stored) => {
      if (currentUid && currentUid !== uid) return;
      let mutated = false;
      for (const item of stored) {
        if (outbox.has(item.reminderId)) continue;
        if (item.operation === 'delete') {
          outbox.set(item.reminderId, {
            reminderId: item.reminderId,
            uid,
            operation: 'delete',
            action: 'delete',
            calendarId: item.calendarId,
            eventId: item.eventId,
            enqueuedAt: item.enqueuedAt,
            attempts: item.attempts,
            nextAttemptAt: item.nextAttemptAt,
            version: item.version,
          });
          mutated = true;
        } else {
          const rem = latestRemindersMap.get(item.reminderId) ?? byId.get(item.reminderId);
          if (rem && rem.status !== 'cancelled') {
            outbox.set(rem.id, {
              reminderId: rem.id,
              uid,
              operation: item.operation,
              action: mapQueueOpToAction(item.operation, rem),
              calendarId: item.calendarId,
              eventId: item.eventId ?? rem.googleEventId,
              reminder: rem,
              enqueuedAt: item.enqueuedAt,
              attempts: item.attempts,
              nextAttemptAt: item.nextAttemptAt,
              version: item.version ?? rem.version,
            });
            mutated = true;
          }
        }
      }
      if (mutated) {
        emitState();
        if (outbox.size > 0 && isTokenValid()) {
          void processOutboxQueue();
        }
      }
    });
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
  const gate = await ensureValidToken();
  if (!gate.ok) {
    return {
      deletedCount: 0,
      failedCount: 0,
      message: 'Reconnect Google Calendar first before removing calendar events.',
    };
  }

  const token = gate.token;
  const calendarId = encodeURIComponent(getCalendarId(settings));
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

      const listRes = await calendarFetchWithRetries(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events?${params.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        },
        fetchFn
      );

      if (listRes.status === 401) {
        clearMemoryToken();
        emitState({ status: 'needs_reconnect', isSyncing: false });
        return {
          deletedCount: 0,
          failedCount: 0,
          message: 'Google Calendar session expired. Please reconnect.',
        };
      }

      if (!listRes.ok) {
        const { message } = await parseErrorReason(listRes);
        emitState({ isSyncing: false, lastError: sanitizeSyncError(message) });
        return {
          deletedCount: 0,
          failedCount: 0,
          message: `Unable to list calendar events: ${message}`,
        };
      }

      const data = (await listRes.json()) as {
        nextPageToken?: string;
        items?: Array<{ id?: string }>;
      };
      for (const item of data.items ?? []) {
        if (item.id) eventIdsToDelete.add(item.id);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    let deletedCount = 0;
    let failedCount = 0;

    for (const eventId of eventIdsToDelete) {
      const delRes = await calendarFetchWithRetries(
        `${CALENDAR_API_BASE}/calendars/${calendarId}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        fetchFn
      );
      if (delRes.ok || delRes.status === 204 || delRes.status === 404 || delRes.status === 410) {
        deletedCount++;
      } else {
        failedCount++;
      }
    }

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
    await clearSyncQueue(uid);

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
 * Checks token validity (with 5-minute safety margin) when the tab regains focus or visibility
 * and flushes queued operations if connected, or transitions cleanly to `needs_reconnect`.
 */
function handleTabResume(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  if (memoryAccessToken && !isTokenValid()) {
    // Token entered the 5-minute expiry window while tab was backgrounded
    clearMemoryToken();
    emitState({
      status: 'needs_reconnect',
      isSyncing: false,
      lastError: 'Google Calendar session is expiring soon. Click Reconnect to keep syncing.',
    });
    return;
  }
  if (outbox.size > 0 && isTokenValid()) {
    void processOutboxQueue();
  }
}

/**
 * Installs window `online`, `focus`, `visibilitychange`, and cross-tab BroadcastChannel listeners once.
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
    handleTabResume();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        handleTabResume();
      }
    });
  }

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
    memoryTokenExpiresAt =
      hooks.expiresAt ?? (hooks.token ? Date.now() + TOKEN_DEFAULT_LIFETIME_MS : 0);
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
