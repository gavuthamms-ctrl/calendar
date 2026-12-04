import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGoogleCalendarEvent,
  computeBackoffDelayMs,
  computeEventStartEnd,
  decideCalendarSyncAction,
  deriveGoogleEventId,
  getPriorityColorId,
} from '../src/lib/googleCalendarMapping.ts';
import {
  __resetCalendarTestState,
  __setCalendarTestHooks,
  deriveGlobalSyncStatus,
  enqueueReminderCalendarSync,
  ensureValidToken,
  executeCalendarOperation,
  getCalendarSyncState,
  isTokenValid,
  normalizePulledCalendarSummary,
  processOutboxQueue,
  pullChangesFromGoogleCalendar,
  reconcilePendingCalendarSyncs,
  resyncAllRemindersWithCalendar,
  subscribeCalendarSyncState,
  TOKEN_SAFETY_MARGIN_MS,
} from '../src/lib/googleCalendar.ts';
import { detectInAppBrowser } from '../src/lib/authHelpers.ts';
import { DEFAULT_USER_SETTINGS, Reminder, UserSettings } from '../src/types.ts';

const baseSettings: UserSettings = {
  ownerId: 'user_123',
  ...DEFAULT_USER_SETTINGS,
  timezone: 'Asia/Kolkata',
  googleCalendarSyncEnabled: true,
  googleCalendarId: 'primary',
  googleCalendarRemindersEnabled: true,
  recreateDeletedEvents: true,
};

const samplePaymentReminder: Reminder = {
  id: 'rem_lic_2026',
  ownerId: 'user_123',
  title: 'LIC Insurance Premium',
  description: 'Annual life policy renewal',
  category: 'Life Insurance',
  isPayment: true,
  amount: 12000,
  currency: 'INR',
  dueDate: '2026-12-15',
  dueTime: '09:00',
  priority: 'high',
  status: 'pending',
  repeatFrequency: 'yearly',
  customIntervalDays: 0,
  recurringSeriesId: 'ser_1',
  occurrenceNumber: 1,
  sevenDayReminderEnabled: true,
  notifyBrowser: true,
  notifyPush: false,
  notifyEmail: false,
  notifyInApp: true,
  notes: 'Pay via UPI autopay',
  paymentReference: 'POL-998877',
  addToGoogleCalendar: true,
};

const sampleActivityReminder: Reminder = {
  ...samplePaymentReminder,
  id: 'rem_dentist_1',
  title: 'Dentist Appointment',
  category: 'Medical Appointments',
  isPayment: false,
  amount: 0,
  priority: 'medium',
  repeatFrequency: 'none',
  paymentReference: undefined,
};

afterEach(() => {
  __resetCalendarTestState();
});

describe('Google Calendar Event ID Derivation', () => {
  it('produces deterministic, lowercase [a-v0-9] IDs between 5 and 1024 chars', () => {
    const id1 = deriveGoogleEventId('rem_lic_2026');
    const id2 = deriveGoogleEventId('rem_lic_2026');
    const idOther = deriveGoogleEventId('rem_lic_2027');

    expect(id1).toBe(id2);
    expect(id1).not.toBe(idOther);
    expect(id1.startsWith('mr')).toBe(true);
    expect(id1).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it('safely handles short, unicode, and very long IDs', () => {
    const shortId = deriveGoogleEventId('a');
    expect(shortId).toMatch(/^[a-v0-9]{5,1024}$/);

    const unicodeId = deriveGoogleEventId('bill_₹_2026_💡');
    expect(unicodeId).toMatch(/^[a-v0-9]{5,1024}$/);

    const longId = deriveGoogleEventId('x'.repeat(800));
    expect(longId.length).toBeLessThanOrEqual(1024);
    expect(longId).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});

describe('Reminder -> Google Calendar Event Mapping', () => {
  it('computes 30-minute timed events with midnight and year rollovers', () => {
    const standard = computeEventStartEnd('2026-12-15', '09:00', 'Asia/Kolkata');
    expect(standard.start.dateTime).toBe('2026-12-15T09:00:00+05:30');
    expect(standard.end.dateTime).toBe('2026-12-15T09:30:00+05:30');
    expect(standard.start.timeZone).toBe('Asia/Kolkata');

    const midnightRollover = computeEventStartEnd('2026-12-31', '23:45', 'Asia/Kolkata');
    expect(midnightRollover.start.dateTime).toBe('2026-12-31T23:45:00+05:30');
    expect(midnightRollover.end.dateTime).toBe('2027-01-01T00:15:00+05:30');
  });

  it('handles DST offsets accurately for America/New_York and Asia/Kolkata', () => {
    const nyWinter = computeEventStartEnd('2026-01-15', '10:00', 'America/New_York');
    expect(nyWinter.start.dateTime).toBe('2026-01-15T10:00:00-05:00');
    expect(nyWinter.end.dateTime).toBe('2026-01-15T10:30:00-05:00');

    const nySummer = computeEventStartEnd('2026-07-15', '10:00', 'America/New_York');
    expect(nySummer.start.dateTime).toBe('2026-07-15T10:00:00-04:00');
    expect(nySummer.end.dateTime).toBe('2026-07-15T10:30:00-04:00');
  });

  it('formats payment vs activity summaries, metadata, colors, and 7-day popup overrides', () => {
    const payEvent = buildGoogleCalendarEvent(samplePaymentReminder, baseSettings);
    expect(payEvent.id).toBe(deriveGoogleEventId(samplePaymentReminder.id));
    expect(payEvent.summary).toContain('💳 LIC Insurance Premium —');
    expect(payEvent.summary).toContain('12,000');
    expect(payEvent.colorId).toBe('6'); // high priority
    expect(payEvent.description).toContain('Category: Life Insurance');
    expect(payEvent.description).toContain('Reference: POL-998877');
    expect(payEvent.description).toContain('Managed by MyReminder — edit in the app');
    expect(payEvent.extendedProperties.private).toEqual({
      myReminderId: 'rem_lic_2026',
      ownerUid: 'user_123',
      source: 'myreminder',
    });
    expect(payEvent.reminders).toEqual({
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 10080 },
        { method: 'popup', minutes: 7200 },
        { method: 'popup', minutes: 4320 },
        { method: 'popup', minutes: 1440 },
        { method: 'popup', minutes: 0 },
      ],
    });

    const activityEvent = buildGoogleCalendarEvent(sampleActivityReminder, {
      timezone: 'Asia/Kolkata',
      googleCalendarRemindersEnabled: false,
    });
    expect(activityEvent.summary).toBe('Dentist Appointment');
    expect(activityEvent.colorId).toBe('9'); // medium priority
    expect(activityEvent.reminders.overrides).toEqual([{ method: 'popup', minutes: 0 }]);
  });

  it('prefixes completed events with checkmark, uses graphite color 8, and clears reminder overrides', () => {
    const completed = buildGoogleCalendarEvent(
      { ...samplePaymentReminder, status: 'completed' },
      baseSettings
    );
    expect(completed.summary.startsWith('✅ 💳 LIC Insurance Premium')).toBe(true);
    expect(completed.colorId).toBe('8');
    expect(completed.reminders.overrides).toEqual([]);
    expect(getPriorityColorId('urgent', 'pending')).toBe('11');
    expect(getPriorityColorId('low', 'pending')).toBe('2');
  });
});

describe('Calendar Sync Action Decision Table', () => {
  it('maps every lifecycle trigger and opt-out state accurately', () => {
    expect(decideCalendarSyncAction('create', samplePaymentReminder, true)).toBe('upsert');
    expect(decideCalendarSyncAction('restore', samplePaymentReminder, true)).toBe('upsert');
    expect(decideCalendarSyncAction('update', samplePaymentReminder, true)).toBe('upsert');
    expect(
      decideCalendarSyncAction('update', { ...samplePaymentReminder, googleEventId: 'mr12345' }, true)
    ).toBe('patch');
    expect(
      decideCalendarSyncAction('postpone', { ...samplePaymentReminder, googleEventId: 'mr12345' }, true)
    ).toBe('patch');
    expect(
      decideCalendarSyncAction('complete', { ...samplePaymentReminder, googleEventId: 'mr12345' }, true)
    ).toBe('patch');
    expect(
      decideCalendarSyncAction('reopen', { ...samplePaymentReminder, googleEventId: 'mr12345' }, true)
    ).toBe('patch');
    expect(decideCalendarSyncAction('cancel', samplePaymentReminder, true)).toBe('delete');
    expect(decideCalendarSyncAction('delete', samplePaymentReminder, true)).toBe('delete');

    // Opt-out on reminder without existing calendar event -> skip
    expect(
      decideCalendarSyncAction('update', { ...samplePaymentReminder, addToGoogleCalendar: false }, true)
    ).toBe('skip');

    // Opt-out on previously synced reminder -> delete from calendar
    expect(
      decideCalendarSyncAction(
        'update',
        { ...samplePaymentReminder, addToGoogleCalendar: false, googleEventId: 'mr12345' },
        true
      )
    ).toBe('delete');

    // Global sync disabled -> skip
    expect(decideCalendarSyncAction('create', samplePaymentReminder, false)).toBe('skip');
  });
});

describe('Retry/Backoff & Calendar REST Error Handling (Mocked Fetch)', () => {
  it('computes exponential backoff with jitter and honors Retry-After headers', () => {
    expect(computeBackoffDelayMs(1, null, () => 0)).toBe(1000);
    expect(computeBackoffDelayMs(2, null, () => 0.5)).toBe(2250);
    expect(computeBackoffDelayMs(3, null, () => 1)).toBe(4500);
    expect(computeBackoffDelayMs(1, '7', () => 0)).toBe(7000);
    expect(computeBackoffDelayMs(10, null, () => 1)).toBe(60_000);
  });

  it('falls back from 409 Conflict on insert to PATCH cleanly', async () => {
    const calls: { url: string; method: string }[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (method === 'POST') {
        return new Response(JSON.stringify({ error: { message: 'Already exists' } }), { status: 409 });
      }
      return new Response(JSON.stringify({ id: deriveGoogleEventId(samplePaymentReminder.id) }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await executeCalendarOperation({
      action: 'upsert',
      reminderId: samplePaymentReminder.id,
      reminder: samplePaymentReminder,
      settings: baseSettings,
      token: 'test-token',
      customFetch: mockFetch,
    });

    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['POST', 'PATCH']);
  });

  it('recreates manually deleted events on 404/410 when recreateDeletedEvents is enabled', async () => {
    const methods: string[] = [];
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      if (method === 'PATCH') {
        return new Response(JSON.stringify({ error: { message: 'Not Found' } }), { status: 404 });
      }
      return new Response(JSON.stringify({ id: deriveGoogleEventId(samplePaymentReminder.id) }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await executeCalendarOperation({
      action: 'patch',
      reminderId: samplePaymentReminder.id,
      reminder: { ...samplePaymentReminder, googleEventId: deriveGoogleEventId(samplePaymentReminder.id) },
      settings: { ...baseSettings, recreateDeletedEvents: true },
      token: 'test-token',
      customFetch: mockFetch,
    });

    expect(res.ok).toBe(true);
    expect(methods).toEqual(['PATCH', 'POST']);
  });

  it('treats 404/410 on DELETE as idempotent success and flags 429 as retryable with Retry-After', async () => {
    const delFetch = vi.fn(async () => new Response(null, { status: 410 })) as unknown as typeof fetch;
    const delRes = await executeCalendarOperation({
      action: 'delete',
      reminderId: samplePaymentReminder.id,
      settings: baseSettings,
      token: 'test-token',
      customFetch: delFetch,
    });
    expect(delRes.ok).toBe(true);

    const rateLimitFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
          status: 429,
          headers: { 'Retry-After': '3' },
        })
    ) as unknown as typeof fetch;

    const rateRes = await executeCalendarOperation({
      action: 'upsert',
      reminderId: samplePaymentReminder.id,
      reminder: samplePaymentReminder,
      settings: baseSettings,
      token: 'test-token',
      customFetch: rateLimitFetch,
    });
    expect(rateRes.ok).toBe(false);
    expect(rateRes.retryable).toBe(true);
    expect(rateRes.retryAfterHeader).toBe('3');
  });

  it('pauses outbox and preserves pending items on 401 Unauthorized', async () => {
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), { status: 401 })
    ) as unknown as typeof fetch;

    __setCalendarTestHooks({
      fetch: mockFetch,
      sleep: async () => {},
      token: 'expired-token',
      settings: baseSettings,
      persistMeta: async () => {},
    });

    enqueueReminderCalendarSync('create', samplePaymentReminder, baseSettings);
    await processOutboxQueue();

    const st = getCalendarSyncState();
    expect(st.status).toBe('needs_reconnect');
    expect(st.pendingCount).toBe(1);
  });

  it('reconcilePendingCalendarSyncs is idempotent and never triggers redundant state or Firestore writes', () => {
    const persistSpy = vi.fn(async () => {});
    const listenerSpy = vi.fn();

    __setCalendarTestHooks({
      token: null,
      settings: baseSettings,
      persistMeta: persistSpy,
    });

    const unsub = subscribeCalendarSyncState(listenerSpy);
    listenerSpy.mockClear();

    const pendingRem: Reminder = {
      ...samplePaymentReminder,
      googleSyncStatus: 'pending',
    };

    // First call adds pending reminder to outbox and emits once
    reconcilePendingCalendarSyncs('user_123', [pendingRem], baseSettings);
    expect(listenerSpy).toHaveBeenCalledTimes(1);
    expect(persistSpy).not.toHaveBeenCalled();

    // Repeated calls (e.g. from React effect re-runs / Firestore snapshots) must be complete no-ops
    reconcilePendingCalendarSyncs('user_123', [{ ...pendingRem }], baseSettings);
    reconcilePendingCalendarSyncs('user_123', [{ ...pendingRem }], baseSettings);
    expect(listenerSpy).toHaveBeenCalledTimes(1);
    expect(persistSpy).not.toHaveBeenCalled();

    unsub();
  });
});

describe('Auth Token Safety Margin, Global Status & In-App Browser Detection', () => {
  it('enforces the 5-minute safety margin and transitions to needs_reconnect before expiry', async () => {
    const now = Date.now();
    __setCalendarTestHooks({
      token: 'valid-token',
      expiresAt: now + TOKEN_SAFETY_MARGIN_MS + 60_000,
    });
    expect(isTokenValid(now)).toBe(true);
    const okGate = await ensureValidToken();
    expect(okGate.ok).toBe(true);

    // Token expiring within 5 minutes is treated as expired proactively
    __setCalendarTestHooks({
      token: 'expiring-token',
      expiresAt: now + TOKEN_SAFETY_MARGIN_MS - 1_000,
    });
    expect(isTokenValid(now)).toBe(false);
    const expiredGate = await ensureValidToken();
    expect(expiredGate.ok).toBe(false);
    expect(getCalendarSyncState().status).toBe('needs_reconnect');
  });

  it('derives all four persistent global sync states accurately', () => {
    const base = {
      status: 'connected' as const,
      accountEmail: 'a@b.com',
      lastSyncAt: null,
      pendingCount: 0,
      failedCount: 0,
      isSyncing: false,
      lastError: null,
      hasEverConnected: true,
    };
    expect(deriveGlobalSyncStatus(base, false)).toBe('offline');
    expect(deriveGlobalSyncStatus({ ...base, isSyncing: true }, true)).toBe('syncing');
    expect(deriveGlobalSyncStatus({ ...base, status: 'needs_reconnect' }, true)).toBe('needs_reconnect');
    expect(deriveGlobalSyncStatus({ ...base, pendingCount: 2 }, true)).toBe('syncing');
    expect(deriveGlobalSyncStatus(base, true)).toBe('synced');
  });

  it('detects social/messenger in-app browsers while allowing standard Chrome and Safari', () => {
    expect(detectInAppBrowser('Mozilla/5.0 Instagram 302.0.0.23.109').isInApp).toBe(true);
    expect(detectInAppBrowser('Mozilla/5.0 WhatsApp/2.23.15').isInApp).toBe(true);
    expect(detectInAppBrowser('Mozilla/5.0 [FBAN/FBIOS;FBAV/420.0]').isInApp).toBe(true);
    expect(detectInAppBrowser('Mozilla/5.0 LinkedInApp/9.2').isInApp).toBe(true);
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      ).isInApp
    ).toBe(false);
  });
});

describe('Calendar 403/409/5xx Recovery, Idempotent Resync All & Pull Changes', () => {
  it('distinguishes 403 rateLimitExceeded (retryable) from 403 insufficientPermissions (non-retryable)', async () => {
    const rateFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Rate Limit Exceeded',
              errors: [{ reason: 'rateLimitExceeded' }],
            },
          }),
          { status: 403 }
        )
    ) as unknown as typeof fetch;

    const rateRes = await executeCalendarOperation({
      action: 'upsert',
      reminderId: samplePaymentReminder.id,
      reminder: samplePaymentReminder,
      settings: baseSettings,
      token: 't',
      customFetch: rateFetch,
    });
    expect(rateRes.ok).toBe(false);
    expect(rateRes.retryable).toBe(true);
    expect(rateRes.insufficientScope).toBeFalsy();

    const scopeFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Insufficient Permission',
              errors: [{ reason: 'insufficientPermissions' }],
            },
          }),
          { status: 403 }
        )
    ) as unknown as typeof fetch;

    const scopeRes = await executeCalendarOperation({
      action: 'upsert',
      reminderId: samplePaymentReminder.id,
      reminder: samplePaymentReminder,
      settings: baseSettings,
      token: 't',
      customFetch: scopeFetch,
    });
    expect(scopeRes.ok).toBe(false);
    expect(scopeRes.retryable).toBeFalsy();
    expect(scopeRes.insufficientScope).toBe(true);
  });

  it('recovers from 409 insert conflict with versioned deterministic event ID when PATCH fails', async () => {
    const methods: string[] = [];
    let postAttempt = 0;
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      if (method === 'POST') {
        postAttempt++;
        if (postAttempt === 1) {
          return new Response(JSON.stringify({ error: { message: 'Conflict' } }), { status: 409 });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { id?: string };
        return new Response(JSON.stringify({ id: body.id }), { status: 200 });
      }
      // PATCH restore fails (e.g. permanently purged cancelled event)
      return new Response(JSON.stringify({ error: { message: 'Gone' } }), { status: 410 });
    }) as unknown as typeof fetch;

    const res = await executeCalendarOperation({
      action: 'upsert',
      reminderId: samplePaymentReminder.id,
      reminder: samplePaymentReminder,
      settings: baseSettings,
      token: 't',
      customFetch: mockFetch,
    });

    expect(res.ok).toBe(true);
    expect(res.eventId).toBe(deriveGoogleEventId(samplePaymentReminder.id, 2));
    expect(methods).toEqual(['POST', 'PATCH', 'POST']);
  });

  it('runs resyncAllRemindersWithCalendar idempotently without creating duplicate events', async () => {
    const remoteEvents = new Map<
      string,
      { id: string; status: string; extendedProperties: { private: { myReminderId: string } } }
    >();
    let postCount = 0;
    let patchCount = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'GET' && url.includes('/events?')) {
        return new Response(JSON.stringify({ items: Array.from(remoteEvents.values()) }), {
          status: 200,
        });
      }
      if (method === 'POST') {
        postCount++;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          id: string;
          extendedProperties: { private: { myReminderId: string } };
        };
        remoteEvents.set(body.id, {
          id: body.id,
          status: 'confirmed',
          extendedProperties: body.extendedProperties,
        });
        return new Response(JSON.stringify({ id: body.id }), { status: 200 });
      }
      if (method === 'PATCH') {
        patchCount++;
        const id = url.split('/events/')[1];
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    __setCalendarTestHooks({
      fetch: mockFetch,
      sleep: async () => {},
      token: 'valid-token',
      settings: baseSettings,
      persistMeta: async () => {},
    });

    // Run 1: creates event
    const run1 = await resyncAllRemindersWithCalendar('user_123', [samplePaymentReminder], baseSettings);
    expect(run1.ok).toBe(true);
    expect(run1.created).toBe(1);
    expect(remoteEvents.size).toBe(1);

    // Run 2: reconciles by myReminderId and patches existing event (0 duplicates!)
    const run2 = await resyncAllRemindersWithCalendar('user_123', [samplePaymentReminder], baseSettings);
    expect(run2.ok).toBe(true);
    expect(run2.created).toBe(0);
    expect(run2.updated).toBe(1);
    expect(remoteEvents.size).toBe(1);
    expect(postCount).toBe(1);
    expect(patchCount).toBe(1);
  });

  it('detects edits and deletions in pullChangesFromGoogleCalendar and normalizes summaries', async () => {
    expect(normalizePulledCalendarSummary('✅ 💳 LIC Insurance Premium — ₹12,000')).toBe(
      'LIC Insurance Premium'
    );
    expect(normalizePulledCalendarSummary('Dentist Appointment')).toBe('Dentist Appointment');

    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          nextSyncToken: 'sync_tok_1',
          items: [
            {
              id: deriveGoogleEventId(samplePaymentReminder.id),
              status: 'confirmed',
              summary: '💳 LIC Premium Updated — ₹12,000',
              start: { dateTime: '2026-12-20T11:30:00+05:30', timeZone: 'Asia/Kolkata' },
              updated: '2026-12-01T10:00:00Z',
              extendedProperties: { private: { myReminderId: samplePaymentReminder.id } },
            },
            {
              id: deriveGoogleEventId(sampleActivityReminder.id),
              status: 'cancelled',
              updated: '2026-12-01T10:05:00Z',
              extendedProperties: { private: { myReminderId: sampleActivityReminder.id } },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    __setCalendarTestHooks({
      fetch: mockFetch,
      sleep: async () => {},
      token: 'valid-token',
      settings: baseSettings,
    });

    const pulled = await pullChangesFromGoogleCalendar(
      'user_123',
      [samplePaymentReminder, sampleActivityReminder],
      baseSettings
    );

    expect(pulled.ok).toBe(true);
    expect(pulled.changes).toHaveLength(2);
    const editChange = pulled.changes.find((c) => c.reminderId === samplePaymentReminder.id);
    expect(editChange?.changeType).toBe('updated');
    expect(editChange?.remoteTitle).toBe('LIC Premium Updated');
    expect(editChange?.remoteDueDate).toBe('2026-12-20');
    expect(editChange?.remoteDueTime).toBe('11:30');

    const deleteChange = pulled.changes.find((c) => c.reminderId === sampleActivityReminder.id);
    expect(deleteChange?.changeType).toBe('deleted');
  });
});

/**
 * Firestore Security Rules Emulator Test Matrix (Manual / CI with `firebase emulators:exec`):
 *
 * 1. ALLOW: Verified owner updates ONLY `['googleEventId', 'googleSyncedAt', 'googleSyncStatus', 'googleSyncError', 'updatedAt']`
 *    on `/users/{uid}/reminders/{id}` with valid `googleEventId` (`^[a-v0-9]{5,1024}$` or `""`), valid enum `googleSyncStatus`,
 *    `googleSyncError.size() <= 200`, and `updatedAt == request.time`.
 * 2. DENY (Shadow Field): Verified owner includes `amount: 0` or `accessToken: "ya29..."` in the same sync metadata update.
 * 3. DENY (Invalid Event ID): Verified owner writes `googleEventId: "INVALID_UPPERCASE!"` or length > 1024.
 * 4. DENY (Cross-User): User B attempts to update `googleSyncStatus` on `/users/userA/reminders/{id}`.
 * 5. DENY (Terminal Cancelled): Verified owner attempts to update sync metadata on a reminder where `existing().status == 'cancelled'`.
 */
