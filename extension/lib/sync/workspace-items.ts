// The slice of the workspace that GitHub sync carries: custom styles, glossaries with their entries, and favorites.
// History and documents stay on this device and only travel through the local export.

import { z } from 'zod';
import { canonical } from '../backup/compare';
import { request, transact, workspaceDb } from '../workspace/db';
import { favoriteSchema, glossarySchema, styleSchema } from '../workspace/snapshot';
import {
  GLOSSARY_NAME_MAX, MAX_ENTRIES, MAX_GLOSSARIES, type StoredEntry, type StoredGlossary,
} from '../workspace/glossaries';
import { MAX_RECORD_TEXT, type Favorite } from '../workspace/history';
import { isLanguageCode } from '../workspace/languages';
import { MAX_CUSTOM_STYLES, STYLE_NAME_MAX, STYLE_PROMPT_MAX, type StoredStyle } from '../workspace/styles';
import type { SyncItems } from './items';

export const STYLE_PREFIX = 'tt.s.';
export const GLOSSARY_PREFIX = 'tt.g.';
export const FAVORITES_PREFIX = 'tt.f.';

type GetDb = () => Promise<IDBDatabase>;

/** Favorites are unbounded, so they share a fixed number of files instead of one file each. */
const FAVORITE_BUCKETS = 16;
/** A gist file over 1 MB comes back truncated, which would make the whole sync fail. */
const MAX_ITEM_BYTES = 700_000;
const STORES = ['styles', 'glossaries', 'glossaryEntries', 'favorites'];

export const isWorkspaceItem = (name: string) =>
  name.startsWith(STYLE_PREFIX) || name.startsWith(GLOSSARY_PREFIX) || name.startsWith(FAVORITES_PREFIX);

export interface SyncSkip { kind: 'glossary' | 'favorites'; label?: string }

export interface WorkspaceItems {
  items: SyncItems;
  /** Items too large for a gist file: they stay local and neither upload nor count as removed. */
  skippedNames: Set<string>;
  skipped: SyncSkip[];
}

type EntryRow = [id: string, src: string, dst: string, createdAt: number];
interface GlossaryItem { g: StoredGlossary; e: EntryRow[] }
interface FavoritesItem { v: Favorite[] }

const entryRowSchema = z.tuple([z.string().min(1).max(128), z.string(), z.string(), z.number().finite()]);
const glossaryItemSchema = z.object({ g: glossarySchema, e: z.array(entryRowSchema) }).strict();
const favoritesItemSchema = z.object({ v: z.array(favoriteSchema) }).strict();

function bucketOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193) >>> 0;
  return hash % FAVORITE_BUCKETS;
}

const bucketName = (bucket: number) => FAVORITES_PREFIX + bucket.toString(16);
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const tooLarge = (value: unknown) => new TextEncoder().encode(canonical(value)).length > MAX_ITEM_BYTES;

/** Null when the workspace database cannot be opened: sync must go on with the settings alone. */
export async function readWorkspaceItems(getDb: GetDb = workspaceDb): Promise<WorkspaceItems | null> {
  if (typeof indexedDB === 'undefined') return null;
  let rows: [StoredStyle[], StoredGlossary[], StoredEntry[], Favorite[]];
  try {
    const db = await getDb();
    rows = await transact(db, STORES, 'readonly', async (tx) => Promise.all(
      STORES.map((name) => request(tx.objectStore(name).getAll() as IDBRequest<unknown[]>)),
    )) as typeof rows;
  } catch (error) {
    console.warn('[TapTranslate] workspace data unavailable for sync:', error);
    return null;
  }
  const [styles, glossaries, entries, favorites] = rows;
  const result: WorkspaceItems = { items: new Map(), skippedNames: new Set(), skipped: [] };

  for (const style of styles) result.items.set(STYLE_PREFIX + style.id, style);

  const entriesOf = new Map<string, StoredEntry[]>();
  for (const entry of entries) entriesOf.set(entry.glossaryId, [...(entriesOf.get(entry.glossaryId) ?? []), entry]);
  for (const glossary of glossaries) {
    const item: GlossaryItem = {
      g: glossary,
      e: (entriesOf.get(glossary.id) ?? []).sort(byId).map((entry): EntryRow => [entry.id, entry.src, entry.dst, entry.createdAt]),
    };
    const name = GLOSSARY_PREFIX + glossary.id;
    if (tooLarge(item)) {
      result.skippedNames.add(name);
      result.skipped.push({ kind: 'glossary', label: glossary.name });
    } else result.items.set(name, item);
  }

  const buckets = new Map<number, Favorite[]>();
  for (const favorite of favorites) buckets.set(bucketOf(favorite.id), [...(buckets.get(bucketOf(favorite.id)) ?? []), favorite]);
  for (const [bucket, list] of buckets) {
    const item: FavoritesItem = { v: list.sort(byId) };
    const name = bucketName(bucket);
    if (tooLarge(item)) {
      result.skippedNames.add(name);
      if (!result.skipped.some((skip) => skip.kind === 'favorites')) result.skipped.push({ kind: 'favorites' });
    } else result.items.set(name, item);
  }
  return result;
}

/**
 * Two devices that both changed a favorites file keep every favorite either of them added.
 * Everything else falls back to the cloud copy winning.
 */
export function mergeWorkspaceConflict(name: string, local: unknown, cloud: unknown): unknown {
  if (!name.startsWith(FAVORITES_PREFIX)) return undefined;
  const left = favoritesItemSchema.safeParse(local);
  const right = favoritesItemSchema.safeParse(cloud);
  if (!left.success || !right.success) return undefined;
  const merged = new Map<string, Favorite>();
  for (const favorite of [...right.data.v, ...left.data.v]) merged.set(favorite.id, favorite);
  return { v: [...merged.values()].sort(byId) } satisfies FavoritesItem;
}

function validStyle(value: unknown, id: string): StoredStyle | null {
  const parsed = styleSchema.safeParse(value);
  if (!parsed.success || parsed.data.id !== id) return null;
  const { name, emoji, prompt } = parsed.data;
  const ok = name.trim() && name.length <= STYLE_NAME_MAX && prompt.trim() && prompt.length <= STYLE_PROMPT_MAX && emoji.trim() && emoji.length <= 8;
  return ok ? parsed.data : null;
}

function validGlossary(value: unknown, id: string): { glossary: StoredGlossary; entries: StoredEntry[] } | null {
  const parsed = glossaryItemSchema.safeParse(value);
  if (!parsed.success || parsed.data.g.id !== id) return null;
  const glossary = parsed.data.g;
  if (!glossary.name.trim() || glossary.name.length > GLOSSARY_NAME_MAX || glossary.description.length > 200
    || !isLanguageCode(glossary.from) || !isLanguageCode(glossary.to)) return null;
  const keys = new Set<string>();
  const entries: StoredEntry[] = [];
  for (const [entryId, src, dst, createdAt] of parsed.data.e) {
    const key = src.toLowerCase();
    if (!src.trim() || !dst.trim() || src.length > 200 || dst.length > 500 || keys.has(key) || entries.length >= MAX_ENTRIES) continue;
    keys.add(key);
    entries.push({ id: entryId, glossaryId: id, src, dst, srcKey: key, createdAt });
  }
  return { glossary, entries };
}

function validFavorites(value: unknown, bucket: number): Favorite[] {
  const parsed = favoritesItemSchema.safeParse(value);
  if (!parsed.success) return [];
  return parsed.data.v.filter((favorite) => bucketOf(favorite.id) === bucket && favorite.src.trim() && favorite.dst.trim()
    && favorite.src.length <= MAX_RECORD_TEXT && favorite.dst.length <= MAX_RECORD_TEXT);
}

/**
 * Writes pulled items into the workspace in one transaction; an undefined value removes the item.
 * Cloud data is untrusted, so anything that would break this extension's own limits is ignored.
 */
export async function applyWorkspaceItems(changes: Map<string, unknown>, getDb: GetDb = workspaceDb): Promise<void> {
  if (!changes.size) return;
  const db = await getDb();
  await transact(db, STORES, 'readwrite', async (tx) => {
    const styles = tx.objectStore('styles');
    const glossaries = tx.objectStore('glossaries');
    const entries = tx.objectStore('glossaryEntries');
    const favorites = tx.objectStore('favorites');

    for (const [name, value] of changes) {
      if (name.startsWith(STYLE_PREFIX)) {
        const id = name.slice(STYLE_PREFIX.length);
        if (value === undefined) { await request(styles.delete(id)); continue; }
        const style = validStyle(value, id);
        if (!style) continue;
        const known = await request(styles.getAllKeys());
        if (!known.includes(id) && known.length >= MAX_CUSTOM_STYLES) continue;
        await request(styles.put(style));
      } else if (name.startsWith(GLOSSARY_PREFIX)) {
        const id = name.slice(GLOSSARY_PREFIX.length);
        const old = await request(entries.index('glossaryId').getAllKeys(id));
        if (value === undefined) {
          await Promise.all([...old.map((key) => request(entries.delete(key))), request(glossaries.delete(id))]);
          continue;
        }
        const incoming = validGlossary(value, id);
        if (!incoming) continue;
        const known = await request(glossaries.getAllKeys());
        if (!known.includes(id) && known.length >= MAX_GLOSSARIES) continue;
        await Promise.all(old.map((key) => request(entries.delete(key))));
        await request(glossaries.put(incoming.glossary));
        await Promise.all(incoming.entries.map((entry) => request(entries.put(entry))));
      } else if (name.startsWith(FAVORITES_PREFIX)) {
        const bucket = Number.parseInt(name.slice(FAVORITES_PREFIX.length), 16);
        if (!Number.isInteger(bucket) || bucket < 0 || bucket >= FAVORITE_BUCKETS) continue;
        const current = await request(favorites.getAll() as IDBRequest<Favorite[]>);
        await Promise.all(current.filter((favorite) => bucketOf(favorite.id) === bucket).map((favorite) => request(favorites.delete(favorite.id))));
        if (value !== undefined) await Promise.all(validFavorites(value, bucket).map((favorite) => request(favorites.put(favorite))));
      }
    }
  });
}
