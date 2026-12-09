// IndexedDB home of the workspace data (history, favorites, glossaries, ...).
// Pages and the background share it through the same origin; chrome.storage.local
// stays reserved for settings and the page-translation cache.

const DB_NAME = 'tap-translate-workspace';

/** Entry N upgrades a database from version N to version N + 1. Never edit a shipped entry. */
const MIGRATIONS: Array<(db: IDBDatabase) => void> = [
  (db) => {
    const history = db.createObjectStore('history', { keyPath: 'id' });
    history.createIndex('createdAt', 'createdAt');
    history.createIndex('type', 'type');
    db.createObjectStore('favorites', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    db.createObjectStore('styles', { keyPath: 'id' });
    db.createObjectStore('glossaries', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    db.createObjectStore('glossaryEntries', { keyPath: 'id' }).createIndex('glossaryId', 'glossaryId');
  },
  (db) => {
    db.createObjectStore('docs', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    // Keyed by document and position, so one key range reads a whole document in order.
    db.createObjectStore('docParagraphs', { keyPath: ['docId', 'idx'] });
  },
  (db) => {
    db.createObjectStore('graphics', { keyPath: 'id' });
    db.createObjectStore('graphicPages', { keyPath: 'id' }).createIndex('projectId', 'projectId');
    // Pixels live apart from the page records, so listing pages never loads them.
    db.createObjectStore('graphicImages', { keyPath: 'pageId' });
  },
];

export const WORKSPACE_DB_VERSION = MIGRATIONS.length;

export function openWorkspaceDb(name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, WORKSPACE_DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      for (let version = event.oldVersion; version < MIGRATIONS.length; version++) MIGRATIONS[version]!(db);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Let a newer extension version upgrade the schema instead of waiting on this connection.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Workspace database upgrade is blocked by another open page'));
  });
}

let shared: Promise<IDBDatabase> | null = null;

/** One connection per page or worker; a failed open is retried by the next call. */
export function workspaceDb(): Promise<IDBDatabase> {
  shared ??= openWorkspaceDb().then(
    (db) => {
      db.addEventListener('close', () => { shared = null; });
      return db;
    },
    (error) => {
      shared = null;
      throw error;
    },
  );
  return shared;
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Runs `work` in one transaction and resolves once it has committed. If `work`
 * rejects, the transaction is aborted so none of its writes persist. `work`
 * must only await IndexedDB requests, or the transaction commits early.
 */
export function transact<T>(
  db: IDBDatabase,
  stores: string | string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    work(tx).then(
      (value) => {
        result = value;
      },
      (error) => {
        reject(error);
        try {
          tx.abort();
        } catch {
          // A failed request already aborted the transaction; the work's own error is the one to report.
        }
      },
    );
  });
}
