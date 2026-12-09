// Whole-workspace snapshot for backups: every text record the workspace keeps, read and replaced as one unit.
// Image blobs never belong here; the backup size limit is meant for text.

import { z } from 'zod';
import { request, transact, workspaceDb } from './db';
import { DOC_EXTS } from './doc-model';
import { DOC_STATUSES, type DocParagraph, type DocRecord } from './docs';
import type { StoredEntry, StoredGlossary } from './glossaries';
import { HISTORY_TYPES, type Favorite, type HistoryItem } from './history';
import type { StoredStyle } from './styles';

type GetDb = () => Promise<IDBDatabase>;

const STORES = ['history', 'favorites', 'styles', 'glossaries', 'glossaryEntries', 'docs', 'docParagraphs'] as const;

const TEXT_MAX = 200_000;
const id = z.string().min(1).max(128);
const label = z.string().max(2000);
const text = z.string().max(TEXT_MAX);
const stamp = z.number().finite();
const count = z.number().int().min(0);

const historySchema = z.object({
  id, type: z.enum(HISTORY_TYPES), src: text, dst: text, from: label, to: label, model: label,
  refId: id.nullable(), createdAt: stamp,
}).strict() satisfies z.ZodType<HistoryItem>;

export const favoriteSchema = z.object({
  id, src: text, dst: text, from: label, to: label, createdAt: stamp,
}).strict() satisfies z.ZodType<Favorite>;

export const styleSchema = z.object({
  id, name: label, emoji: label, prompt: text, createdAt: stamp,
}).strict() satisfies z.ZodType<StoredStyle>;

export const glossarySchema = z.object({
  id, name: label, from: label, to: label, description: text, createdAt: stamp,
}).strict() satisfies z.ZodType<StoredGlossary>;

/** The lowercased lookup key is derived, so it never travels. */
const entrySchema = z.object({
  id, glossaryId: id, src: label, dst: label, createdAt: stamp,
}).strict() satisfies z.ZodType<Omit<StoredEntry, 'srcKey'>>;

const docSchema = z.object({
  id, title: label, sourceName: label, ext: z.enum(DOC_EXTS), from: label, to: label,
  providerId: label, modelId: label, model: label, glossaryId: label, styleId: label,
  status: z.enum(DOC_STATUSES), errorCode: label, error: text,
  total: count, done: count, run: count, createdAt: stamp, updatedAt: stamp,
}).strict() satisfies z.ZodType<DocRecord>;

const paragraphSchema = z.object({
  docId: id, idx: count, src: text, dst: text, ok: z.boolean(),
  skip: z.boolean().optional(), time: label.optional(), cueId: label.optional(),
}).strict() satisfies z.ZodType<DocParagraph>;

export const workspaceSnapshotSchema = z.object({
  history: z.array(historySchema),
  favorites: z.array(favoriteSchema),
  styles: z.array(styleSchema),
  glossaries: z.array(glossarySchema),
  glossaryEntries: z.array(entrySchema),
  docs: z.array(docSchema),
  docParagraphs: z.array(paragraphSchema),
}).strict();

export type WorkspaceSnapshot = z.infer<typeof workspaceSnapshotSchema>;

/** False where IndexedDB does not exist at all, so a backup can say it has no workspace part. */
export const workspaceAvailable = (): boolean => typeof indexedDB !== 'undefined';

function assertUnique(records: ReadonlyArray<{ id: string }>, name: string): Set<string> {
  const ids = new Set(records.map((record) => record.id));
  if (ids.size !== records.length) throw new Error(`Invalid backup: workspace.${name}`);
  return ids;
}

/** Rejects a snapshot whose records point at records that are not there. */
export function parseWorkspaceSnapshot(raw: unknown): WorkspaceSnapshot {
  const snapshot = workspaceSnapshotSchema.parse(raw);
  for (const name of ['history', 'favorites', 'styles', 'glossaries', 'glossaryEntries', 'docs'] as const) assertUnique(snapshot[name], name);
  const glossaries = new Set(snapshot.glossaries.map((glossary) => glossary.id));
  if (snapshot.glossaryEntries.some((entry) => !glossaries.has(entry.glossaryId))) throw new Error('Invalid backup: workspace.glossaryEntries');
  const docs = new Set(snapshot.docs.map((doc) => doc.id));
  const positions = new Set<string>();
  for (const paragraph of snapshot.docParagraphs) {
    const key = `${paragraph.docId}:${paragraph.idx}`;
    if (!docs.has(paragraph.docId) || positions.has(key)) throw new Error('Invalid backup: workspace.docParagraphs');
    positions.add(key);
  }
  return snapshot;
}

export const emptyWorkspaceSnapshot = (): WorkspaceSnapshot => ({
  history: [], favorites: [], styles: [], glossaries: [], glossaryEntries: [], docs: [], docParagraphs: [],
});

export async function exportWorkspaceSnapshot(getDb: GetDb = workspaceDb): Promise<WorkspaceSnapshot> {
  const db = await getDb();
  // One read transaction: the stores are copied as they were at a single moment.
  const all = await transact(db, [...STORES], 'readonly', async (tx) => Promise.all(
    STORES.map((name) => request(tx.objectStore(name).getAll() as IDBRequest<unknown[]>)),
  ));
  const [history, favorites, styles, glossaries, entries, docs, docParagraphs] = all as [
    HistoryItem[], Favorite[], StoredStyle[], StoredGlossary[], StoredEntry[], DocRecord[], DocParagraph[],
  ];
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    history: history.sort(byId),
    favorites: favorites.sort(byId),
    styles: styles.sort(byId),
    glossaries: glossaries.sort(byId),
    glossaryEntries: entries.map(({ srcKey: _srcKey, ...entry }) => entry).sort(byId),
    docs: docs.sort(byId),
    docParagraphs: docParagraphs.sort((a, b) => (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : a.idx - b.idx)),
  };
}

/** All or nothing: one transaction clears every store and writes the snapshot, and an error leaves the old data. */
export async function replaceWorkspaceSnapshot(snapshot: WorkspaceSnapshot, getDb: GetDb = workspaceDb): Promise<void> {
  const db = await getDb();
  await transact(db, [...STORES], 'readwrite', async (tx) => {
    const pending: Array<Promise<unknown>> = STORES.map((name) => request(tx.objectStore(name).clear()));
    const put = (name: (typeof STORES)[number], records: readonly unknown[]) => {
      const store = tx.objectStore(name);
      for (const record of records) pending.push(request(store.put(record)));
    };
    try {
      put('history', snapshot.history);
      put('favorites', snapshot.favorites);
      put('styles', snapshot.styles);
      put('glossaries', snapshot.glossaries);
      put('glossaryEntries', snapshot.glossaryEntries.map((entry) => ({ ...entry, srcKey: entry.src.toLowerCase() })));
      // A run that was in flight cannot continue after a restore; queue it again under a new run number.
      put('docs', snapshot.docs.map((doc) => (doc.status === 'processing' ? { ...doc, status: 'queued', run: doc.run + 1 } : doc)));
      put('docParagraphs', snapshot.docParagraphs);
    } catch (error) {
      // A record IndexedDB refuses throws at once; the requests already issued fail when the transaction aborts.
      void Promise.allSettled(pending);
      throw error;
    }
    await Promise.all(pending);
  });
}
