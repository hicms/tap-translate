// Translated documents and subtitles: one record per file plus one record per paragraph, in IndexedDB.
// The queue and the pages share them; every state change goes through here so both sides agree on it.

import { newestFirst, addHistoryIn, removeHistoryByRefIn, MAX_RECORD_TEXT, type Page, type PageQuery } from './history';
import { request, transact } from './db';
import { isSubtitleExt, MAX_PARAGRAPHS, type DocExt, type ParsedParagraph } from './doc-model';
import { WorkspaceDataError } from './errors';
import { excerpt } from './format';
import { newId, nextStamp } from './ids';
import { isLanguageCode } from './languages';

export const DOC_STATUSES = ['queued', 'processing', 'done', 'failed'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const MAX_DOC_TITLE = 200;
const HISTORY_PREVIEW_PARAGRAPHS = 3;
const HISTORY_PREVIEW_CHARS = 200;

export interface DocRecord {
  id: string;
  title: string;
  sourceName: string;
  ext: DocExt;
  from: string;
  to: string;
  providerId: string;
  modelId: string;
  /** Display name of the engine the document was started with. */
  model: string;
  /** '' means none. */
  glossaryId: string;
  styleId: string;
  status: DocStatus;
  /** Why the last run failed: an error code, and the detail the upstream gave. */
  errorCode: string;
  error: string;
  total: number;
  done: number;
  /** Bumped whenever the work is restarted, so a run that was replaced can tell its writes are stale. */
  run: number;
  createdAt: number;
  updatedAt: number;
}

export interface DocParagraph {
  docId: string;
  idx: number;
  src: string;
  dst: string;
  /** Translated, edited by hand, or not to be translated at all. */
  ok: boolean;
  skip?: boolean;
  time?: string;
  cueId?: string;
}

export interface NewDoc {
  title: string;
  sourceName: string;
  ext: DocExt;
  from: string;
  to: string;
  providerId: string;
  modelId: string;
  model: string;
  glossaryId: string;
  styleId: string;
  paragraphs: readonly ParsedParagraph[];
}

export interface RestartOptions {
  to?: string;
  providerId?: string;
  modelId?: string;
  model?: string;
  glossaryId?: string;
  styleId?: string;
}

export type DocGroup = 'doc' | 'subtitle';

type GetDb = () => Promise<IDBDatabase>;

const DOCS = 'docs';
const PARAGRAPHS = 'docParagraphs';
const STORES = [DOCS, PARAGRAPHS, 'history'];

const rangeOf = (docId: string) => IDBKeyRange.bound([docId, 0], [docId, Number.MAX_SAFE_INTEGER]);

function requireLanguages(from: string, to: string): void {
  if (!isLanguageCode(to)) throw new WorkspaceDataError('invalid', 'to');
  if (from !== 'auto' && !isLanguageCode(from)) throw new WorkspaceDataError('invalid', 'from');
}

async function loadDoc(tx: IDBTransaction, id: string): Promise<DocRecord> {
  const doc = await request(tx.objectStore(DOCS).get(id) as IDBRequest<DocRecord | undefined>);
  if (!doc) throw new WorkspaceDataError('notFound', 'doc');
  return doc;
}

async function paragraphsOf(tx: IDBTransaction, docId: string): Promise<DocParagraph[]> {
  return request(tx.objectStore(PARAGRAPHS).getAll(rangeOf(docId)) as IDBRequest<DocParagraph[]>);
}

/** The document, if the run that is writing is still the current one. */
async function currentRun(tx: IDBTransaction, id: string, run: number): Promise<DocRecord | null> {
  const doc = await request(tx.objectStore(DOCS).get(id) as IDBRequest<DocRecord | undefined>);
  return doc && doc.run === run && doc.status === 'processing' ? doc : null;
}

export function createDocsRepo(getDb: GetDb) {
  return {
    async create(input: NewDoc): Promise<DocRecord> {
      requireLanguages(input.from, input.to);
      if (input.paragraphs.length === 0 || input.paragraphs.length > MAX_PARAGRAPHS) throw new WorkspaceDataError('limit', 'paragraphs');
      const sourceName = input.sourceName.trim().slice(0, MAX_DOC_TITLE);
      const title = input.title.trim().slice(0, MAX_DOC_TITLE) || sourceName;
      if (!title) throw new WorkspaceDataError('invalid', 'title');
      const stamp = nextStamp();
      const doc: DocRecord = {
        id: newId(8), title, sourceName, ext: input.ext, from: input.from, to: input.to,
        providerId: input.providerId, modelId: input.modelId, model: input.model,
        glossaryId: input.glossaryId, styleId: input.styleId,
        status: 'queued', errorCode: '', error: '',
        total: input.paragraphs.length, done: input.paragraphs.filter((paragraph) => paragraph.skip).length,
        run: 0, createdAt: stamp, updatedAt: stamp,
      };
      const db = await getDb();
      await transact(db, [DOCS, PARAGRAPHS], 'readwrite', async (tx) => {
        await request(tx.objectStore(DOCS).put(doc));
        const store = tx.objectStore(PARAGRAPHS);
        await Promise.all(input.paragraphs.map((paragraph, idx) => request(store.put({
          docId: doc.id, idx, src: paragraph.src, dst: '', ok: Boolean(paragraph.skip),
          ...(paragraph.skip ? { skip: true } : {}),
          ...(paragraph.time ? { time: paragraph.time } : {}),
          ...(paragraph.cueId ? { cueId: paragraph.cueId } : {}),
        } satisfies DocParagraph))));
      });
      return doc;
    },

    async get(id: string): Promise<DocRecord | null> {
      const db = await getDb();
      return transact(db, DOCS, 'readonly', async (tx) => (await request(tx.objectStore(DOCS).get(id) as IDBRequest<DocRecord | undefined>)) ?? null);
    },

    list(query: PageQuery & { group?: DocGroup } = {}): Promise<Page<DocRecord>> {
      const needle = query.q?.trim().toLowerCase() ?? '';
      return newestFirst<DocRecord>(getDb, DOCS, (doc) => (
        (!query.group || isSubtitleExt(doc.ext) === (query.group === 'subtitle'))
        && (!needle || doc.title.toLowerCase().includes(needle) || doc.sourceName.toLowerCase().includes(needle))
      ), query);
    },

    /** Every paragraph of a document, in order. */
    async paragraphs(docId: string): Promise<DocParagraph[]> {
      const db = await getDb();
      return transact(db, PARAGRAPHS, 'readonly', (tx) => paragraphsOf(tx, docId));
    },

    /** Paragraphs that still need a translation. */
    async pending(docId: string): Promise<DocParagraph[]> {
      const db = await getDb();
      const all = await transact(db, PARAGRAPHS, 'readonly', (tx) => paragraphsOf(tx, docId));
      return all.filter((paragraph) => !paragraph.ok);
    },

    /** Takes the oldest waiting document and marks it as being worked on. */
    async claim(): Promise<DocRecord | null> {
      const db = await getDb();
      return transact(db, DOCS, 'readwrite', async (tx) => {
        const store = tx.objectStore(DOCS);
        const queued = (await request(store.getAll() as IDBRequest<DocRecord[]>))
          .filter((doc) => doc.status === 'queued')
          .sort((a, b) => a.createdAt - b.createdAt)[0];
        if (!queued) return null;
        const claimed: DocRecord = { ...queued, status: 'processing', errorCode: '', error: '', updatedAt: nextStamp() };
        await request(store.put(claimed));
        return claimed;
      });
    },

    /** Puts documents a previous worker left half done back in the queue. */
    async resetProcessing(): Promise<void> {
      const db = await getDb();
      await transact(db, DOCS, 'readwrite', async (tx) => {
        const store = tx.objectStore(DOCS);
        const stuck = (await request(store.getAll() as IDBRequest<DocRecord[]>)).filter((doc) => doc.status === 'processing');
        await Promise.all(stuck.map((doc) => request(store.put({ ...doc, status: 'queued', run: doc.run + 1 }))));
      });
    },

    /** Stores one translation. False when the run was replaced or the document removed, so the caller should stop. */
    async completeParagraph(docId: string, idx: number, dst: string, run: number): Promise<boolean> {
      const db = await getDb();
      return transact(db, [DOCS, PARAGRAPHS], 'readwrite', async (tx) => {
        const doc = await currentRun(tx, docId, run);
        if (!doc) return false;
        const store = tx.objectStore(PARAGRAPHS);
        const paragraph = await request(store.get([docId, idx]) as IDBRequest<DocParagraph | undefined>);
        if (!paragraph) return false;
        // The user may have edited this paragraph while it was being translated; their text wins.
        if (paragraph.ok) return true;
        await request(store.put({ ...paragraph, dst, ok: true }));
        await request(tx.objectStore(DOCS).put({ ...doc, done: doc.done + 1, updatedAt: nextStamp() }));
        return true;
      });
    },

    /** The user's own text for one paragraph. */
    async editParagraph(docId: string, idx: number, dst: string): Promise<void> {
      if (dst.length > MAX_RECORD_TEXT) throw new WorkspaceDataError('invalid', 'dst');
      const db = await getDb();
      await transact(db, [DOCS, PARAGRAPHS], 'readwrite', async (tx) => {
        const doc = await loadDoc(tx, docId);
        const store = tx.objectStore(PARAGRAPHS);
        const paragraph = await request(store.get([docId, idx]) as IDBRequest<DocParagraph | undefined>);
        if (!paragraph || paragraph.skip) throw new WorkspaceDataError('notFound', 'paragraph');
        await request(store.put({ ...paragraph, dst, ok: true }));
        if (!paragraph.ok) await request(tx.objectStore(DOCS).put({ ...doc, done: Math.min(doc.total, doc.done + 1), updatedAt: nextStamp() }));
      });
    },

    /** Marks the document done and records it in the history. Null when some paragraph is still open or the run is stale. */
    async finish(docId: string, run: number): Promise<DocRecord | null> {
      const db = await getDb();
      return transact(db, STORES, 'readwrite', async (tx) => {
        const doc = await currentRun(tx, docId, run);
        if (!doc) return null;
        const paragraphs = await paragraphsOf(tx, docId);
        if (paragraphs.some((paragraph) => !paragraph.ok)) return null;
        const finished: DocRecord = { ...doc, status: 'done', errorCode: '', error: '', done: doc.total, updatedAt: nextStamp() };
        await request(tx.objectStore(DOCS).put(finished));
        await removeHistoryByRefIn(tx, docId);
        const preview = paragraphs.filter((paragraph) => !paragraph.skip && paragraph.dst.trim())
          .slice(0, HISTORY_PREVIEW_PARAGRAPHS).map((paragraph) => paragraph.dst).join('\n');
        await addHistoryIn(tx, {
          type: 'doc', src: doc.title, dst: excerpt(preview, HISTORY_PREVIEW_CHARS), from: doc.from, to: doc.to, model: doc.model, refId: docId,
        });
        return finished;
      });
    },

    async fail(docId: string, run: number, errorCode: string, error: string): Promise<void> {
      const db = await getDb();
      await transact(db, DOCS, 'readwrite', async (tx) => {
        const doc = await currentRun(tx, docId, run);
        if (doc) await request(tx.objectStore(DOCS).put({ ...doc, status: 'failed', errorCode, error, updatedAt: nextStamp() }));
      });
    },

    /** Queues a failed document again; paragraphs that were translated stay translated. */
    async retry(id: string): Promise<DocRecord> {
      const db = await getDb();
      return transact(db, DOCS, 'readwrite', async (tx) => {
        const doc = await loadDoc(tx, id);
        if (doc.status !== 'failed') return doc;
        const queued: DocRecord = { ...doc, status: 'queued', errorCode: '', error: '', run: doc.run + 1, updatedAt: nextStamp() };
        await request(tx.objectStore(DOCS).put(queued));
        return queued;
      });
    },

    /** Starts over: every translation is dropped and the options may change. A run in progress is replaced. */
    async restart(id: string, options: RestartOptions = {}): Promise<DocRecord> {
      if (options.to !== undefined && !isLanguageCode(options.to)) throw new WorkspaceDataError('invalid', 'to');
      const db = await getDb();
      return transact(db, STORES, 'readwrite', async (tx) => {
        const doc = await loadDoc(tx, id);
        const store = tx.objectStore(PARAGRAPHS);
        const paragraphs = await paragraphsOf(tx, id);
        await Promise.all(paragraphs.map((paragraph) => request(store.put({ ...paragraph, dst: '', ok: Boolean(paragraph.skip) }))));
        await removeHistoryByRefIn(tx, id);
        const restarted: DocRecord = {
          ...doc,
          to: options.to ?? doc.to,
          providerId: options.providerId ?? doc.providerId,
          modelId: options.modelId ?? doc.modelId,
          model: options.model ?? doc.model,
          glossaryId: options.glossaryId ?? doc.glossaryId,
          styleId: options.styleId ?? doc.styleId,
          status: 'queued', errorCode: '', error: '',
          done: paragraphs.filter((paragraph) => paragraph.skip).length,
          run: doc.run + 1, updatedAt: nextStamp(),
        };
        await request(tx.objectStore(DOCS).put(restarted));
        return restarted;
      });
    },

    /** Deletes the document, its paragraphs and its history entry. */
    async remove(id: string): Promise<void> {
      const db = await getDb();
      await transact(db, STORES, 'readwrite', async (tx) => {
        await loadDoc(tx, id);
        await request(tx.objectStore(DOCS).delete(id));
        await request(tx.objectStore(PARAGRAPHS).delete(rangeOf(id)));
        await removeHistoryByRefIn(tx, id);
      });
    },
  };
}

export type DocsRepo = ReturnType<typeof createDocsRepo>;

export const isActiveStatus = (status: DocStatus) => status === 'queued' || status === 'processing';
