import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearSyncQueue,
  collapseQueueOperation,
  enqueueSyncOperation,
  getQueuedOperations,
  getQueueSize,
  removeSyncOperation,
  SyncQueueItem,
  updateSyncOperationRetry,
} from '../src/lib/offlineQueue.ts';

beforeEach(async () => {
  await clearSyncQueue();
});

describe('Offline Sync Queue Operation Collapsing', () => {
  it('collapses create + update -> create while preserving original enqueuedAt', () => {
    const first = collapseQueueOperation(
      undefined,
      {
        reminderId: 'rem_1',
        uid: 'u1',
        operation: 'create',
        calendarId: 'primary',
        version: 1,
      },
      1000
    )!;

    const merged = collapseQueueOperation(
      first,
      {
        reminderId: 'rem_1',
        uid: 'u1',
        operation: 'update',
        calendarId: 'primary',
        version: 2,
      },
      2000
    );

    expect(merged).not.toBeNull();
    expect(merged?.operation).toBe('create');
    expect(merged?.enqueuedAt).toBe(1000);
    expect(merged?.updatedAt).toBe(2000);
    expect(merged?.version).toBe(2);
  });

  it('collapses create + delete -> null (cancels out completely)', () => {
    const first = collapseQueueOperation(
      undefined,
      {
        reminderId: 'rem_2',
        uid: 'u1',
        operation: 'create',
        calendarId: 'primary',
      },
      1000
    )!;

    const merged = collapseQueueOperation(
      first,
      {
        reminderId: 'rem_2',
        uid: 'u1',
        operation: 'delete',
        calendarId: 'primary',
      },
      1500
    );

    expect(merged).toBeNull();
  });

  it('collapses update + delete -> delete and delete + create -> create', () => {
    const updated = collapseQueueOperation(
      undefined,
      {
        reminderId: 'rem_3',
        uid: 'u1',
        operation: 'update',
        calendarId: 'primary',
        eventId: 'mr12345',
      },
      1000
    )!;

    const deleted = collapseQueueOperation(
      updated,
      {
        reminderId: 'rem_3',
        uid: 'u1',
        operation: 'delete',
        calendarId: 'primary',
      },
      1500
    )!;
    expect(deleted.operation).toBe('delete');
    expect(deleted.eventId).toBe('mr12345');

    const recreated = collapseQueueOperation(
      deleted,
      {
        reminderId: 'rem_3',
        uid: 'u1',
        operation: 'create',
        calendarId: 'primary',
      },
      2500
    )!;
    expect(recreated.operation).toBe('create');
  });
});

describe('IndexedDB Persistence, Ordering & Non-Secret Guarantee', () => {
  it('persists entries in IndexedDB, deduplicates by reminderId, and returns strict FIFO order', async () => {
    await enqueueSyncOperation(
      { reminderId: 'rem_b', uid: 'user_a', operation: 'create', calendarId: 'primary' },
      2000
    );
    await enqueueSyncOperation(
      { reminderId: 'rem_a', uid: 'user_a', operation: 'update', calendarId: 'primary', eventId: 'mr11111' },
      1000
    );
    // Update on rem_b collapses into its existing create entry
    await enqueueSyncOperation(
      { reminderId: 'rem_b', uid: 'user_a', operation: 'update', calendarId: 'primary', version: 2 },
      3000
    );

    const queued = await getQueuedOperations('user_a');
    expect(queued).toHaveLength(2);
    expect(queued.map((i) => i.reminderId)).toEqual(['rem_a', 'rem_b']);
    expect(queued[1].operation).toBe('create');
    expect(queued[1].version).toBe(2);

    // Ensure zero secret/token properties exist on stored records
    for (const item of queued as Array<SyncQueueItem & Record<string, unknown>>) {
      expect(item.accessToken).toBeUndefined();
      expect(item.token).toBeUndefined();
      expect(item.authorization).toBeUndefined();
    }
  });

  it('removes cancelled create+delete entries from IndexedDB and isolates queues per user', async () => {
    await enqueueSyncOperation(
      { reminderId: 'rem_ephemeral', uid: 'user_a', operation: 'create', calendarId: 'primary' },
      1000
    );
    const collapsed = await enqueueSyncOperation(
      { reminderId: 'rem_ephemeral', uid: 'user_a', operation: 'delete', calendarId: 'primary' },
      1200
    );
    expect(collapsed).toBeNull();
    expect(await getQueueSize('user_a')).toBe(0);

    await enqueueSyncOperation(
      { reminderId: 'rem_u1', uid: 'user_1', operation: 'create', calendarId: 'primary' },
      1000
    );
    await enqueueSyncOperation(
      { reminderId: 'rem_u2', uid: 'user_2', operation: 'create', calendarId: 'primary' },
      1000
    );

    await updateSyncOperationRetry('rem_u1', 2, 5000);
    const u1Items = await getQueuedOperations('user_1');
    expect(u1Items).toHaveLength(1);
    expect(u1Items[0].attempts).toBe(2);
    expect(u1Items[0].nextAttemptAt).toBe(5000);

    await clearSyncQueue('user_1');
    expect(await getQueueSize('user_1')).toBe(0);
    expect(await getQueueSize('user_2')).toBe(1);

    await removeSyncOperation('rem_u2');
    expect(await getQueueSize('user_2')).toBe(0);
  });
});
