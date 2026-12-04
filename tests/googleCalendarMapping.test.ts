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
  enqueueReminderCalendarSync,
  executeCalendarOperation,
  getCalendarSyncState,
  processOutboxQueue,
  reconcilePendingCalendarSyncs,
  subscribeCalendarSyncState,
} from '../src/lib/googleCalendar.ts';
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
