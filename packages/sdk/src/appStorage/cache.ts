/**
 * Optional IndexedDB cache for app storage. Falls back to a no-op when IndexedDB
 * is missing or blocked (private mode, sandboxed iframe).
 */

const DB_NAME = 'shellui-app-storage';
const STORE = 'entries';
const DB_VERSION = 1;

/** Reserved IndexedDB key for the opaque host scope that owns the current cache. */
export const APP_STORAGE_ACTIVE_SCOPE_KEY = '__active_scope__';

export type AppStorageCache = {
  get: (key: string) => Promise<unknown | undefined>;
  set: (key: string, value: unknown) => Promise<void>;
  delete: (key: string) => Promise<void>;
  clear: () => Promise<void>;
};

const noopCache: AppStorageCache = {
  get: async () => undefined,
  set: async () => undefined,
  delete: async () => undefined,
  clear: async () => undefined,
};

function indexedDbFactory(): IDBFactory | null {
  try {
    const factory = globalThis.indexedDB;
    return factory ?? null;
  } catch {
    return null;
  }
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function runStore<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = run(tx.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function createAppStorageCache(): AppStorageCache {
  const factory = indexedDbFactory();
  if (!factory) return noopCache;

  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (!dbPromise) {
      dbPromise = openDb(factory).catch((error) => {
        dbPromise = null;
        throw error;
      });
    }
    return dbPromise;
  };

  const safe = async <T>(run: (database: IDBDatabase) => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run(await db());
    } catch {
      return fallback;
    }
  };

  return {
    get: (key) =>
      safe((database) => runStore(database, 'readonly', (store) => store.get(key)), undefined),
    set: (key, value) =>
      safe(async (database) => {
        await runStore(database, 'readwrite', (store) => store.put(value, key));
      }, undefined),
    delete: (key) =>
      safe(async (database) => {
        await runStore(database, 'readwrite', (store) => store.delete(key));
      }, undefined),
    clear: () =>
      safe(async (database) => {
        await runStore(database, 'readwrite', (store) => store.clear());
      }, undefined),
  };
}

export function cacheKey(scopeId: string, kind: string, scope: string, name: string): string {
  return `${scopeId}\n${kind}\n${scope}\n${name}`;
}
