// Translation history and favorites. Both are plain newest-first lists in IndexedDB.

import { request, transact } from './db';
import { requireText, WorkspaceDataError } from './errors';
import { newId, nextStamp } from './ids';
import { isLanguageCode } from './languages';

export const HISTORY_TYPES = ['text', 'doc', 'image', 'graphic', 'web'] as const;
export type HistoryType = (typeof HISTORY_TYPES)[number];

/** Oldest records beyond this are dropped so the data stays within the backup size limit. */
export const HISTORY_LIMIT = 2000;
export const MAX_RECORD_TEXT = 20000;

export interface HistoryItem {
  id: string;
  type: HistoryType;
  src: string;
  dst: string;
  from: string;
  to: string;
  /** Display name of the engine that produced the translation. */
  model: string;
  refId: string | null;
  createdAt: number;
}

export interface Favorite {
  id: string;
  src: string;
  dst: string;
  from: string;
  to: string;
  createdAt: number;
}

export interface PageQuery {
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
}

type GetDb = () => Promise<IDBDatabase>;

function matches(item: { src: string; dst: string }, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return item.src.toLowerCase().includes(needle) || item.dst.toLowerCase().includes(needle);
}

/** Newest-first records of one store that pass `keep`, cut to one page. */
export async function newestFirst<T extends { createdAt: number }>(
  getDb: GetDb, store: string, keep: (item: T) => boolean, query: PageQuery,
): Promise<Page<T>> {
  const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)));
  const offset = (Math.max(1, Math.floor(query.page ?? 1)) - 1) * pageSize;
  const db = await getDb();
  const all = await transact(db, store, 'readonly', (tx) => request(tx.objectStore(store).getAll() as IDBRequest<T[]>));
  const kept = all.filter(keep).sort((a, b) => b.createdAt - a.createdAt);
  return { items: kept.slice(offset, offset + pageSize), total: kept.length };
}

type NewHistoryItem = Omit<HistoryItem, 'id' | 'createdAt' | 'refId'> & { refId?: string | null };

/** Adds a record inside a transaction that already covers the history store, trimming the oldest beyond the limit. */
export async function addHistoryIn(tx: IDBTransaction, input: NewHistoryItem): Promise<HistoryItem> {
  const item: HistoryItem = {
    ...input,
    refId: input.refId ?? null,
    id: newId(8),
    createdAt: nextStamp(),
  };
  const store = tx.objectStore('history');
  await request(store.put(item));
  const excess = (await request(store.count())) - HISTORY_LIMIT;
  if (excess > 0) {
    const oldest = await request(store.index('createdAt').getAll(undefined, excess) as IDBRequest<HistoryItem[]>);
    await Promise.all(oldest.map((record) => request(store.delete(record.id))));
  }
  return item;
}

/** Removes the records that belong to one reference, inside a transaction that covers the history store. */
export async function removeHistoryByRefIn(tx: IDBTransaction, refId: string): Promise<void> {
  const store = tx.objectStore('history');
  const all = await request(store.getAll() as IDBRequest<HistoryItem[]>);
  await Promise.all(all.filter((item) => item.refId === refId).map((item) => request(store.delete(item.id))));
}

export function createHistoryRepo(getDb: GetDb) {
  return {
    async add(input: NewHistoryItem): Promise<HistoryItem> {
      const db = await getDb();
      return transact(db, 'history', 'readwrite', (tx) => addHistoryIn(tx, input));
    },

    list(query: PageQuery & { type?: HistoryType | '' } = {}): Promise<Page<HistoryItem>> {
      const needle = query.q?.trim() ?? '';
      return newestFirst<HistoryItem>(getDb, 'history', (item) => (!query.type || item.type === query.type) && matches(item, needle), query);
    },

    async remove(id: string): Promise<void> {
      const db = await getDb();
      await transact(db, 'history', 'readwrite', (tx) => request(tx.objectStore('history').delete(id)));
    },

    async removeByRef(refId: string): Promise<void> {
      const db = await getDb();
      await transact(db, 'history', 'readwrite', (tx) => removeHistoryByRefIn(tx, refId));
    },

    async clear(): Promise<void> {
      const db = await getDb();
      await transact(db, 'history', 'readwrite', (tx) => request(tx.objectStore('history').clear()));
    },
  };
}

export function createFavoritesRepo(getDb: GetDb) {
  return {
    /** Saving the same translation twice returns the existing favorite. */
    async add(input: { src: string; dst: string; from: string; to: string }): Promise<Favorite> {
      const src = requireText(input.src, 'src', MAX_RECORD_TEXT, { trim: false });
      const dst = requireText(input.dst, 'dst', MAX_RECORD_TEXT, { trim: false });
      if (!isLanguageCode(input.to) || (input.from !== 'auto' && !isLanguageCode(input.from))) {
        throw new WorkspaceDataError('invalid', 'language');
      }
      const db = await getDb();
      return transact(db, 'favorites', 'readwrite', async (tx) => {
        const store = tx.objectStore('favorites');
        const all = await request(store.getAll() as IDBRequest<Favorite[]>);
        const existing = all.find((item) => item.src === src && item.dst === dst && item.from === input.from && item.to === input.to);
        if (existing) return existing;
        const favorite: Favorite = { id: newId(8), src, dst, from: input.from, to: input.to, createdAt: nextStamp() };
        await request(store.put(favorite));
        return favorite;
      });
    },

    list(query: PageQuery = {}): Promise<Page<Favorite>> {
      const needle = query.q?.trim() ?? '';
      return newestFirst<Favorite>(getDb, 'favorites', (item) => matches(item, needle), query);
    },

    async remove(id: string): Promise<void> {
      const db = await getDb();
      await transact(db, 'favorites', 'readwrite', async (tx) => {
        const store = tx.objectStore('favorites');
        if ((await request(store.count(id))) === 0) throw new WorkspaceDataError('notFound', 'favorite');
        await request(store.delete(id));
      });
    },
  };
}
