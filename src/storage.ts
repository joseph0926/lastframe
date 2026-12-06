import { isFrameUsable, type Frame } from './frame';
import { matchRoute, maskSignature, type ResolvedPolicy } from './policy';

const DB_NAME = 'lastframe';
const DB_VERSION = 1;
const STORE = 'frames';
/** Database of the predecessor package, `@firsttx/prepaint`. Removed on first prune. */
const LEGACY_DB_NAME = 'firsttx-prepaint';
/**
 * Key of the record that changes on every clear. It lives in the frames store, not
 * a store of its own, so the schema version stays at 1 and older Lastframe versions
 * can still open the database. Frame keys always contain `|`, so they never collide.
 */
const CLEAR_MARK_KEY = 'clear-mark';

interface ClearMarkRecord {
  key: typeof CLEAR_MARK_KEY;
  mark: string;
}

function newClearMark(): ClearMarkRecord {
  return { key: CLEAR_MARK_KEY, mark: `${Date.now()}-${Math.random()}` };
}

function markOf(record: unknown): string | null {
  const mark = (record as Partial<ClearMarkRecord> | undefined)?.mark;
  return typeof mark === 'string' ? mark : null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      // Let a newer version of the page upgrade the schema instead of blocking it.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    request.onblocked = () => reject(new Error('IndexedDB open is blocked by another tab'));
  });
}

export function readFrame(db: IDBDatabase, key: string): Promise<unknown> {
  const tx = db.transaction(STORE, 'readonly');
  return requestToPromise(tx.objectStore(STORE).get(key));
}

/**
 * Reads the clear mark as of this transaction's place in the order of transactions,
 * so a clear in any tab is seen exactly when its transaction was created first.
 */
export function readClearMark(db: IDBDatabase): Promise<string | null> {
  const tx = db.transaction(STORE, 'readonly');
  return requestToPromise(tx.objectStore(STORE).get(CLEAR_MARK_KEY)).then(markOf);
}

export type WriteResult = 'written' | 'kept-newer' | 'cleared' | 'unwanted';

/**
 * Stores the frame unless the frames were cleared since `clearMark` was read,
 * `wanted()` turns false, or the store already holds a newer capture of the same
 * key, which another tab can write while this one is still capturing. The checks
 * run inside the write transaction, after every transaction of another tab that
 * was created before it.
 */
export async function writeFrame(
  db: IDBDatabase,
  frame: Frame,
  clearMark: string | null,
  wanted: () => boolean,
): Promise<WriteResult> {
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  let result: WriteResult = 'unwanted';
  const markRequest = store.get(CLEAR_MARK_KEY);
  const frameRequest = store.get(frame.key);
  // Requests of one transaction succeed in order, so the mark is known here.
  frameRequest.onsuccess = () => {
    if (markOf(markRequest.result) !== clearMark) {
      result = 'cleared';
      return;
    }
    if (!wanted()) return;
    const stored = frameRequest.result as { capturedAt?: unknown } | undefined;
    if (typeof stored?.capturedAt === 'number' && stored.capturedAt > frame.capturedAt) {
      result = 'kept-newer';
      return;
    }
    store.put(frame);
    result = 'written';
  };
  await transactionDone(tx);
  return result;
}

/** Deletes every frame and changes the clear mark in one transaction. */
export async function clearFrameStore(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  store.clear();
  store.put(newClearMark());
  await transactionDone(tx);
}

/**
 * Deletes every frame the current policy would refuse to show, then keeps only the
 * newest `maxFrames`. Returns the number of deleted frames.
 *
 * It also adds the clear mark when there is none, so a clear by an older Lastframe
 * version in another tab, which deletes the mark without replacing it, is noticed.
 */
export async function pruneFrames(
  db: IDBDatabase,
  policy: ResolvedPolicy | null,
  scope: string | null,
  now = Date.now(),
): Promise<number> {
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const kept: Array<{ key: IDBValidKey; capturedAt: number }> = [];
  let deleted = 0;
  let hasClearMark = false;

  await new Promise<void>((resolve, reject) => {
    const cursorRequest = store.openCursor();
    cursorRequest.onerror = () => reject(cursorRequest.error ?? new Error('Frame scan failed'));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        resolve();
        return;
      }
      if (cursor.primaryKey === CLEAR_MARK_KEY) {
        hasClearMark = true;
        cursor.continue();
        return;
      }
      const value = cursor.value as Partial<Frame> | undefined;
      const route = policy && typeof value?.route === 'string' ? value.route : null;
      const rule = route ? matchRoute(policy, route) : null;
      const usable =
        policy !== null &&
        rule !== null &&
        isFrameUsable(value, {
          policy,
          route: rule,
          key: cursor.primaryKey as string,
          scope,
          maskSignature: maskSignature(rule.mask),
          now,
        });
      if (usable) {
        kept.push({ key: cursor.primaryKey, capturedAt: value.capturedAt });
      } else {
        cursor.delete();
        deleted += 1;
      }
      cursor.continue();
    };
  });

  if (!hasClearMark) store.put(newClearMark());

  if (policy && kept.length > policy.maxFrames) {
    kept.sort((a, b) => b.capturedAt - a.capturedAt);
    for (const { key } of kept.slice(policy.maxFrames)) {
      store.delete(key);
      deleted += 1;
    }
  }

  await transactionDone(tx);
  return deleted;
}

export function deleteLegacyDatabase(): void {
  try {
    indexedDB.deleteDatabase(LEGACY_DB_NAME);
  } catch {}
}
