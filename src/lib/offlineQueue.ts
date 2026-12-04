/**
 * IndexedDB-backed offline sync queue for Google Calendar operations.
 *
 * Security guarantee: stores ONLY non-secret reminder IDs and sync metadata
 * (never OAuth access tokens, credentials, or sensitive payloads).
 *
 * Integrity guarantees:
 * - Persists across tab closes, reloads, and crashes via IndexedDB (with memory fallback).
 * - Preserves deterministic FIFO ordering by enqueuedAt.
 * - Collapses redundant operations on the same reminder:
 *     create + update -> create
 *     create + delete -> removed (no-op)
 *     update + delete -> delete
 *     delete + create -> create
 */

export type QueueOperationKind = 'create' | 'update' | 'delete';

export interface SyncQueueItem {
  reminderId: string;
  uid: string;
  operation: QueueOperationKind;
  calendarId: string;
  eventId?: string;
  enqueuedAt: number;
  updatedAt: number;
  attempts: number;
  nextAttemptAt: number;
  version?: number;
}

export interface EnqueueOperationInput {
  reminderId: string;
  uid: string;
  operation: QueueOperationKind;
  calendarId: string;
  eventId?: string;
  version?: number;
}

const DB_NAME = 'myreminder_sync_db';
const DB_VERSION = 1;
const STORE_NAME = 'outbox';

const memoryFallbackStore = new Map<string, SyncQueueItem>();

/**
 * Pure operation collapse reducer.
 * Returns null when the combined operations cancel each other out (e.g. create + delete).
 */
export function collapseQueueOperation(
  existing: SyncQueueItem | undefined,
  incoming: EnqueueOperationInput,
  nowMs: number = Date.now()
): SyncQueueItem | null {
  if (!existing) {
    return {
      reminderId: incoming.reminderId,
      uid: incoming.uid,
      operation: incoming.operation,
      calendarId: incoming.calendarId,
      eventId: incoming.eventId,
      enqueuedAt: nowMs,
      updatedAt: nowMs,
      attempts: 0,
      nextAttemptAt: nowMs,
      version: incoming.version,
    };
  }

  // Unsynced local create followed by delete -> nothing to send remotely
  if (existing.operation === 'create' && incoming.operation === 'delete') {
    return null;
  }

  // Unsynced local create followed by edit -> remains a create with latest metadata
  if (existing.operation === 'create' && incoming.operation === 'update') {
    return {
      ...existing,
      uid: incoming.uid,
      calendarId: incoming.calendarId,
      eventId: incoming.eventId ?? existing.eventId,
      updatedAt: nowMs,
      attempts: 0,
      nextAttemptAt: nowMs,
      version: incoming.version ?? existing.version,
    };
  }

  // Pending edit followed by delete -> delete only
  if (existing.operation === 'update' && incoming.operation === 'delete') {
    return {
      ...existing,
      uid: incoming.uid,
      operation: 'delete',
      calendarId: incoming.calendarId,
      eventId: incoming.eventId ?? existing.eventId,
      updatedAt: nowMs,
      attempts: 0,
      nextAttemptAt: nowMs,
      version: incoming.version ?? existing.version,
    };
  }

  // Pending delete followed by create -> create supersedes delete
  if (existing.operation === 'delete' && incoming.operation === 'create') {
    return {
      ...existing,
      uid: incoming.uid,
      operation: 'create',
      calendarId: incoming.calendarId,
      eventId: incoming.eventId,
      updatedAt: nowMs,
      attempts: 0,
      nextAttemptAt: nowMs,
      version: incoming.version,
    };
  }

  // Same operation repeated (create+create, update+update, delete+delete) or delete+update
  return {
    ...existing,
    uid: incoming.uid,
    operation: incoming.operation,
    calendarId: incoming.calendarId,
    eventId: incoming.eventId ?? existing.eventId,
    updatedAt: nowMs,
    attempts: 0,
    nextAttemptAt: nowMs,
    version: incoming.version ?? existing.version,
  };
}

function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'reminderId' });
        store.createIndex('by_uid', 'uid', { unique: false });
        store.createIndex('by_enqueuedAt', 'enqueuedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB sync queue'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T>
): Promise<T> {
  const db = await openQueueDb();
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    const result = await fn(store);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    return result;
  } finally {
    db.close();
  }
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * Enqueues (and collapses) a sync operation in IndexedDB.
 * Returns the resulting queued item, or null if collapsed to a no-op (create + delete).
 */
export async function enqueueSyncOperation(
  incoming: EnqueueOperationInput,
  nowMs: number = Date.now()
): Promise<SyncQueueItem | null> {
  if (!hasIndexedDB()) {
    const existing = memoryFallbackStore.get(incoming.reminderId);
    const collapsed = collapseQueueOperation(existing, incoming, nowMs);
    if (!collapsed) {
      memoryFallbackStore.delete(incoming.reminderId);
    } else {
      memoryFallbackStore.set(incoming.reminderId, collapsed);
    }
    return collapsed;
  }

  try {
    return await withStore('readwrite', async (store) => {
      const existing = (await idbRequestToPromise(
        store.get(incoming.reminderId)
      )) as SyncQueueItem | undefined;
      const collapsed = collapseQueueOperation(existing, incoming, nowMs);
      if (!collapsed) {
        await idbRequestToPromise(store.delete(incoming.reminderId));
        return null;
      }
      await idbRequestToPromise(store.put(collapsed));
      return collapsed;
    });
  } catch {
    const existing = memoryFallbackStore.get(incoming.reminderId);
    const collapsed = collapseQueueOperation(existing, incoming, nowMs);
    if (!collapsed) {
      memoryFallbackStore.delete(incoming.reminderId);
    } else {
      memoryFallbackStore.set(incoming.reminderId, collapsed);
    }
    return collapsed;
  }
}

export async function removeSyncOperation(reminderId: string): Promise<void> {
  memoryFallbackStore.delete(reminderId);
  if (!hasIndexedDB()) return;
  try {
    await withStore('readwrite', async (store) => {
      await idbRequestToPromise(store.delete(reminderId));
    });
  } catch {
    // Fallback already cleaned
  }
}

export async function updateSyncOperationRetry(
  reminderId: string,
  attempts: number,
  nextAttemptAt: number
): Promise<void> {
  const mem = memoryFallbackStore.get(reminderId);
  if (mem) {
    memoryFallbackStore.set(reminderId, {
      ...mem,
      attempts,
      nextAttemptAt,
      updatedAt: Date.now(),
    });
  }
  if (!hasIndexedDB()) return;
  try {
    await withStore('readwrite', async (store) => {
      const existing = (await idbRequestToPromise(
        store.get(reminderId)
      )) as SyncQueueItem | undefined;
      if (!existing) return;
      await idbRequestToPromise(
        store.put({
          ...existing,
          attempts,
          nextAttemptAt,
          updatedAt: Date.now(),
        })
      );
    });
  } catch {
    // Ignore IDB failure
  }
}

/**
 * Reads all queued operations (optionally filtered by uid) sorted strictly by enqueuedAt ascending.
 */
export async function getQueuedOperations(uid?: string): Promise<SyncQueueItem[]> {
  if (!hasIndexedDB()) {
    return Array.from(memoryFallbackStore.values())
      .filter((item) => (!uid ? true : item.uid === uid))
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  }

  try {
    const items = await withStore('readonly', async (store) => {
      const all = (await idbRequestToPromise(store.getAll())) as SyncQueueItem[];
      return all ?? [];
    });
    return items
      .filter((item) => (!uid ? true : item.uid === uid))
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  } catch {
    return Array.from(memoryFallbackStore.values())
      .filter((item) => (!uid ? true : item.uid === uid))
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  }
}

export async function getQueueSize(uid?: string): Promise<number> {
  const items = await getQueuedOperations(uid);
  return items.length;
}

export async function clearSyncQueue(uid?: string): Promise<void> {
  if (!uid) {
    memoryFallbackStore.clear();
  } else {
    for (const [key, item] of memoryFallbackStore.entries()) {
      if (item.uid === uid) memoryFallbackStore.delete(key);
    }
  }

  if (!hasIndexedDB()) return;
  try {
    await withStore('readwrite', async (store) => {
      if (!uid) {
        await idbRequestToPromise(store.clear());
        return;
      }
      const all = (await idbRequestToPromise(store.getAll())) as SyncQueueItem[];
      for (const item of all) {
        if (item.uid === uid) {
          await idbRequestToPromise(store.delete(item.reminderId));
        }
      }
    });
  } catch {
    // Ignore IDB failure
  }
}
