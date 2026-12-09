// Glossaries (user-made and the bundled common ones), their entries and CSV exchange.

import { csvCell, parseCsv } from './csv';
import { request, transact } from './db';
import { requireText, WorkspaceDataError } from './errors';
import { newId, nextStamp } from './ids';
import { isLanguageCode } from './languages';
import type { GlossaryPair } from './prompt';
import { COMMON_GLOSSARY_SEEDS } from './seed';

export const MAX_GLOSSARIES = 50;
export const GLOSSARY_NAME_MAX = 40;
export const MAX_ENTRIES = 20000;
export const MAX_IMPORT_ROWS = 5000;
export const COMMON_PREFIX = 'common:';

export interface Glossary {
  id: string;
  name: string;
  from: string;
  to: string;
  description: string;
  entryCount: number;
  createdAt: number;
}

export interface GlossaryEntry {
  id: string;
  glossaryId: string;
  src: string;
  dst: string;
  createdAt: number;
}

export interface StoredGlossary extends Omit<Glossary, 'entryCount'> {}

export interface StoredEntry extends GlossaryEntry {
  /** Lowercased source, unique within a glossary. */
  srcKey: string;
}

export interface GlossaryInput {
  name: string;
  from: string;
  to: string;
  description?: string;
}

export interface CommonGlossary {
  /** Prefixed with `common:`; usable wherever a glossary id is accepted. */
  id: string;
  name: string;
  nameZh: string;
  from: string;
  to: string;
  entryCount: number;
}

type GetDb = () => Promise<IDBDatabase>;

function parseSeedEntries(text: string): GlossaryPair[] {
  return text.split('\n').flatMap((line) => {
    const [src = '', dst = ''] = line.split('|');
    return src && dst ? [{ src: src.trim(), dst: dst.trim() }] : [];
  });
}

export const COMMON_GLOSSARIES: readonly CommonGlossary[] = COMMON_GLOSSARY_SEEDS.map((seed) => ({
  id: `${COMMON_PREFIX}${seed.id}`,
  name: seed.name,
  nameZh: seed.nameZh,
  from: 'en',
  to: 'zh',
  entryCount: parseSeedEntries(seed.entries).length,
}));

function validateGlossary(input: GlossaryInput): Omit<StoredGlossary, 'id' | 'createdAt'> {
  if (!isLanguageCode(input.from)) throw new WorkspaceDataError('invalid', 'from');
  if (!isLanguageCode(input.to)) throw new WorkspaceDataError('invalid', 'to');
  return {
    name: requireText(input.name, 'name', GLOSSARY_NAME_MAX),
    from: input.from,
    to: input.to,
    description: (input.description ?? '').trim().slice(0, 200),
  };
}

const HEADER_SRC = ['src', 'source', 'term', '原文', '术语', '源语言', '原词'];
const HEADER_DST = ['dst', 'target', 'translation', '译文', '译法', '目标语言', '译词'];

export function createGlossariesRepo(getDb: GetDb) {
  const stores = ['glossaries', 'glossaryEntries'];

  async function entriesOf(tx: IDBTransaction, glossaryId: string): Promise<StoredEntry[]> {
    return request(tx.objectStore('glossaryEntries').index('glossaryId').getAll(glossaryId) as IDBRequest<StoredEntry[]>);
  }

  async function requireGlossary(tx: IDBTransaction, id: string): Promise<StoredGlossary> {
    const glossary = await request(tx.objectStore('glossaries').get(id) as IDBRequest<StoredGlossary | undefined>);
    if (!glossary) throw new WorkspaceDataError('notFound', 'glossary');
    return glossary;
  }

  async function insertGlossary(tx: IDBTransaction, input: GlossaryInput): Promise<StoredGlossary> {
    const fields = validateGlossary(input);
    const store = tx.objectStore('glossaries');
    if ((await request(store.count())) >= MAX_GLOSSARIES) throw new WorkspaceDataError('limit', 'glossaries');
    const glossary: StoredGlossary = { id: `g_${newId(6)}`, ...fields, createdAt: nextStamp() };
    await request(store.put(glossary));
    return glossary;
  }

  function newEntry(glossaryId: string, src: string, dst: string): StoredEntry {
    return { id: newId(8), glossaryId, src, srcKey: src.toLowerCase(), dst, createdAt: nextStamp() };
  }

  const toGlossary = (glossary: StoredGlossary, entryCount: number): Glossary => ({ ...glossary, entryCount });
  const toEntry = ({ srcKey: _srcKey, ...entry }: StoredEntry): GlossaryEntry => entry;

  return {
    /** The user's glossaries, newest first. */
    async list(): Promise<Glossary[]> {
      const db = await getDb();
      return transact(db, stores, 'readonly', async (tx) => {
        const all = await request(tx.objectStore('glossaries').getAll() as IDBRequest<StoredGlossary[]>);
        const counted = await Promise.all(all.map(async (glossary) => toGlossary(
          glossary,
          await request(tx.objectStore('glossaryEntries').index('glossaryId').count(glossary.id)),
        )));
        return counted.sort((a, b) => b.createdAt - a.createdAt);
      });
    },

    async create(input: GlossaryInput): Promise<Glossary> {
      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => toGlossary(await insertGlossary(tx, input), 0));
    },

    async update(id: string, input: Partial<GlossaryInput>): Promise<Glossary> {
      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => {
        const current = await requireGlossary(tx, id);
        const fields = validateGlossary({ ...current, ...input });
        const glossary = { ...current, ...fields };
        await request(tx.objectStore('glossaries').put(glossary));
        return toGlossary(glossary, (await entriesOf(tx, id)).length);
      });
    },

    async remove(id: string): Promise<void> {
      const db = await getDb();
      await transact(db, stores, 'readwrite', async (tx) => {
        await requireGlossary(tx, id);
        const entries = tx.objectStore('glossaryEntries');
        await Promise.all((await entriesOf(tx, id)).map((entry) => request(entries.delete(entry.id))));
        await request(tx.objectStore('glossaries').delete(id));
      });
    },

    async listEntries(glossaryId: string, query: { q?: string; page?: number; pageSize?: number } = {}): Promise<{ items: GlossaryEntry[]; total: number }> {
      const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)));
      const offset = (Math.max(1, Math.floor(query.page ?? 1)) - 1) * pageSize;
      const needle = query.q?.trim().toLowerCase() ?? '';
      const db = await getDb();
      const all = await transact(db, stores, 'readonly', async (tx) => {
        await requireGlossary(tx, glossaryId);
        return entriesOf(tx, glossaryId);
      });
      const kept = all
        .filter((entry) => !needle || entry.src.toLowerCase().includes(needle) || entry.dst.toLowerCase().includes(needle))
        .sort((a, b) => b.createdAt - a.createdAt);
      return { items: kept.slice(offset, offset + pageSize).map(toEntry), total: kept.length };
    },

    async addEntry(glossaryId: string, input: GlossaryPair): Promise<GlossaryEntry> {
      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => {
        await requireGlossary(tx, glossaryId);
        const src = requireText(input.src, 'src', 200);
        const dst = requireText(input.dst, 'dst', 500);
        const existing = await entriesOf(tx, glossaryId);
        if (existing.some((entry) => entry.srcKey === src.toLowerCase())) throw new WorkspaceDataError('duplicate', 'src');
        if (existing.length >= MAX_ENTRIES) throw new WorkspaceDataError('limit', 'entries');
        const entry = newEntry(glossaryId, src, dst);
        await request(tx.objectStore('glossaryEntries').put(entry));
        return toEntry(entry);
      });
    },

    async updateEntry(glossaryId: string, entryId: string, input: GlossaryPair): Promise<GlossaryEntry> {
      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => {
        await requireGlossary(tx, glossaryId);
        const existing = await entriesOf(tx, glossaryId);
        const current = existing.find((entry) => entry.id === entryId);
        if (!current) throw new WorkspaceDataError('notFound', 'entry');
        const src = requireText(input.src, 'src', 200);
        const dst = requireText(input.dst, 'dst', 500);
        if (existing.some((entry) => entry.id !== entryId && entry.srcKey === src.toLowerCase())) {
          throw new WorkspaceDataError('duplicate', 'src');
        }
        const entry = { ...current, src, srcKey: src.toLowerCase(), dst };
        await request(tx.objectStore('glossaryEntries').put(entry));
        return toEntry(entry);
      });
    },

    async removeEntry(glossaryId: string, entryId: string): Promise<void> {
      const db = await getDb();
      await transact(db, stores, 'readwrite', async (tx) => {
        await requireGlossary(tx, glossaryId);
        const entry = (await entriesOf(tx, glossaryId)).find((item) => item.id === entryId);
        if (!entry) throw new WorkspaceDataError('notFound', 'entry');
        await request(tx.objectStore('glossaryEntries').delete(entryId));
      });
    },

    /** Copies a bundled glossary into the user's own ones. `description` is stored as given. */
    async addCommon(commonId: string, description: string): Promise<Glossary> {
      const seed = COMMON_GLOSSARY_SEEDS.find((item) => item.id === commonId.replace(COMMON_PREFIX, ''));
      if (!seed) throw new WorkspaceDataError('notFound', 'common glossary');
      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => {
        const glossary = await insertGlossary(tx, { name: seed.nameZh, from: 'en', to: 'zh', description });
        const store = tx.objectStore('glossaryEntries');
        const entries = parseSeedEntries(seed.entries).map((pair) => newEntry(glossary.id, pair.src, pair.dst));
        await Promise.all(entries.map((entry) => request(store.put(entry))));
        return toGlossary(glossary, entries.length);
      });
    },

    /** Imports `source,target` rows; duplicates, empty and over-long rows are skipped. */
    async importCsv(glossaryId: string, csv: string): Promise<{ imported: number }> {
      if (!csv.trim()) throw new WorkspaceDataError('invalid', 'csv');
      const body = csv.startsWith('\ufeff') ? csv.slice(1) : csv;
      const firstLine = body.split('\n').map((line) => line.replace(/\r$/, '')).find((line) => line.trim()) ?? '';
      const delimiter = !firstLine.includes(',') && firstLine.includes('\t') ? '\t' : ',';
      const rows = parseCsv(csv, delimiter).filter((row) => row.some((cell) => cell.trim()));
      const header = rows[0];
      if (header && HEADER_SRC.includes(header[0]?.trim().toLowerCase() ?? '') && HEADER_DST.includes(header[1]?.trim().toLowerCase() ?? '')) {
        rows.shift();
      }
      if (rows.length > MAX_IMPORT_ROWS) throw new WorkspaceDataError('limit', 'rows');

      const db = await getDb();
      return transact(db, stores, 'readwrite', async (tx) => {
        await requireGlossary(tx, glossaryId);
        const existing = await entriesOf(tx, glossaryId);
        const keys = new Set(existing.map((entry) => entry.srcKey));
        const store = tx.objectStore('glossaryEntries');
        let count = existing.length;
        const added: StoredEntry[] = [];
        for (const row of rows) {
          const src = row[0]?.trim() ?? '';
          const dst = row[1]?.trim() ?? '';
          if (!src || !dst || src.length > 200 || dst.length > 500 || keys.has(src.toLowerCase()) || count >= MAX_ENTRIES) continue;
          keys.add(src.toLowerCase());
          count += 1;
          added.push(newEntry(glossaryId, src, dst));
        }
        await Promise.all(added.map((entry) => request(store.put(entry))));
        return { imported: added.length };
      });
    },

    async exportCsv(glossaryId: string): Promise<{ name: string; csv: string }> {
      const db = await getDb();
      const { glossary, entries } = await transact(db, stores, 'readonly', async (tx) => ({
        glossary: await requireGlossary(tx, glossaryId),
        entries: await entriesOf(tx, glossaryId),
      }));
      const lines = ['原文,译文', ...entries.sort((a, b) => a.createdAt - b.createdAt).map((entry) => `${csvCell(entry.src)},${csvCell(entry.dst)}`)];
      return { name: glossary.name, csv: `\ufeff${lines.join('\r\n')}\r\n` };
    },

    /** Entries used for translation: the user's glossary or a bundled one (`common:` ids). */
    async resolveEntries(id: string): Promise<GlossaryPair[]> {
      if (!id) return [];
      if (id.startsWith(COMMON_PREFIX)) {
        const seed = COMMON_GLOSSARY_SEEDS.find((item) => item.id === id.slice(COMMON_PREFIX.length));
        if (!seed) throw new WorkspaceDataError('notFound', 'glossary');
        return parseSeedEntries(seed.entries);
      }
      const db = await getDb();
      const entries = await transact(db, stores, 'readonly', async (tx) => {
        await requireGlossary(tx, id);
        return entriesOf(tx, id);
      });
      return entries.map(({ src, dst }) => ({ src, dst }));
    },
  };
}
