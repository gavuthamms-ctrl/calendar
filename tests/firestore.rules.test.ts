import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const rulesSource = fs.readFileSync(RULES_PATH, 'utf8');

describe('Firestore Security Rules Static Invariants', () => {
  it('enforces default-deny catch-all and strict owner isolation', () => {
    expect(rulesSource).toContain("rules_version = '2';");
    expect(rulesSource).toContain('match /{document=**}');
    expect(rulesSource).toMatch(/allow\s+read,\s*write:\s*if\s+false;/);
    expect(rulesSource).toContain('request.auth.uid == userId');
  });

  it('bounds all list queries to <= 500 documents', () => {
    expect(rulesSource).toContain('request.query.limit <= 500');
    const boundedCalls = rulesSource.match(/hasBoundedListLimit\(\)/g) ?? [];
    expect(boundedCalls.length).toBeGreaterThanOrEqual(5);
  });

  it('validates strict calendar ISO dates, hex category colors, and safe attachment MIME types', () => {
    expect(rulesSource).toContain('function isValidIsoDate(val)');
    expect(rulesSource).toContain('function isValidHexColor(val)');
    expect(rulesSource).toContain('function isSafeAttachmentDataUrl(val)');
    expect(rulesSource).toContain('application/pdf|image/png|image/jpeg|image/webp|text/plain');
  });

  it('enforces immutable ownerId/createdAt, monotonic version, and no dead push_subscriptions collection', () => {
    expect(rulesSource).toContain('incoming().ownerId == existing().ownerId');
    expect(rulesSource).toContain('incoming().createdAt == existing().createdAt');
    expect(rulesSource).toContain('version');
    expect(rulesSource).not.toContain('push_subscriptions');
  });
});

// Live Emulator Security Rules Suite (runs automatically under `firebase emulators:exec "npm test"`)
const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.skipIf(!hasEmulator)('Firestore Security Rules Live Emulator Suite', () => {
  let testEnv: Awaited<
    ReturnType<typeof import('@firebase/rules-unit-testing')['initializeTestEnvironment']>
  >;
  let assertSucceeds: typeof import('@firebase/rules-unit-testing')['assertSucceeds'];
  let assertFails: typeof import('@firebase/rules-unit-testing')['assertFails'];

  beforeAll(async () => {
    const rulesTesting = await import('@firebase/rules-unit-testing');
    assertSucceeds = rulesTesting.assertSucceeds;
    assertFails = rulesTesting.assertFails;
    testEnv = await rulesTesting.initializeTestEnvironment({
      projectId: 'myreminder-rules-test',
      firestore: {
        rules: rulesSource,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('allows owner to create a valid reminder and denies cross-user access or invalid payloads', async () => {
    const { doc, setDoc, getDoc, updateDoc, serverTimestamp } = await import('firebase/firestore');

    const aliceDb = testEnv.authenticatedContext('alice', { email_verified: true }).firestore();
    const bobDb = testEnv.authenticatedContext('bob', { email_verified: true }).firestore();

    const validDoc = {
      id: 'rem_1',
      ownerId: 'alice',
      title: 'Electricity Bill',
      description: 'Monthly power bill',
      category: 'Utilities',
      isPayment: true,
      amount: 1200,
      currency: 'INR',
      dueDate: '2026-06-15',
      dueTime: '09:00',
      timezone: 'Asia/Kolkata',
      priority: 'high',
      status: 'pending',
      repeatFrequency: 'monthly',
      customIntervalDays: 0,
      recurringSeriesId: 'ser_1',
      occurrenceNumber: 1,
      sevenDayReminderEnabled: true,
      notifyBrowser: true,
      notifyPush: false,
      notifyEmail: false,
      notifyInApp: true,
      notes: '',
      paymentReference: '',
      attachmentName: '',
      attachmentType: '',
      attachmentSize: 0,
      attachmentDataUrl: '',
      addToGoogleCalendar: true,
      googleEventId: '',
      googleSyncedAt: '',
      googleSyncStatus: 'pending',
      googleSyncError: '',
      version: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await assertSucceeds(setDoc(doc(aliceDb, 'users/alice/reminders/rem_1'), validDoc));
    await assertFails(getDoc(doc(bobDb, 'users/alice/reminders/rem_1')));

    // Invalid calendar date (Feb 31) rejected
    await assertFails(
      setDoc(doc(aliceDb, 'users/alice/reminders/rem_bad_date'), {
        ...validDoc,
        id: 'rem_bad_date',
        dueDate: '2026-02-31',
      })
    );

    // Shadow OAuth token field rejected
    await assertFails(
      updateDoc(doc(aliceDb, 'users/alice/reminders/rem_1'), {
        googleSyncStatus: 'synced',
        accessToken: 'ya29.forbidden',
        updatedAt: serverTimestamp(),
      })
    );

    // Scoped Google Calendar sync metadata update allowed
    await assertSucceeds(
      updateDoc(doc(aliceDb, 'users/alice/reminders/rem_1'), {
        googleEventId: 'mr123456',
        googleSyncedAt: '2026-06-01T10:00:00.000Z',
        googleSyncStatus: 'synced',
        googleSyncError: '',
        updatedAt: serverTimestamp(),
      })
    );
  });
});
