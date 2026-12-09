// Translation styles: the built-in presets plus up to 20 custom ones.

import { request, transact } from './db';
import { requireText, WorkspaceDataError } from './errors';
import { newId, nextStamp } from './ids';
import { BUILTIN_STYLES } from './seed';

export const MAX_CUSTOM_STYLES = 20;
export const STYLE_NAME_MAX = 20;
export const STYLE_PROMPT_MAX = 500;

export interface StyleItem {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
  builtin: boolean;
}

export interface StoredStyle {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
  createdAt: number;
}

export interface StyleInput {
  name: string;
  emoji?: string;
  prompt: string;
}

type GetDb = () => Promise<IDBDatabase>;

const BUILTIN_NAMES_EN: Record<string, string> = {
  'builtin:default': 'Standard',
  'builtin:formal': 'Formal',
  'builtin:casual': 'Casual',
  'builtin:academic': 'Academic',
  'builtin:literary': 'Literary',
  'builtin:business': 'Business',
  'builtin:concise': 'Concise',
};

/** The built-in styles are stored with Chinese names; an English page shows their English ones. */
export function styleDisplayName(style: Pick<StyleItem, 'id' | 'name'>, zh: boolean): string {
  return zh ? style.name : (BUILTIN_NAMES_EN[style.id] ?? style.name);
}

const builtinItems: StyleItem[] = BUILTIN_STYLES.map((style) => ({ ...style, builtin: true }));

function validate(input: StyleInput): Pick<StoredStyle, 'name' | 'emoji' | 'prompt'> {
  return {
    name: requireText(input.name, 'name', STYLE_NAME_MAX),
    emoji: requireText(input.emoji?.trim() ? input.emoji : '✨', 'emoji', 8),
    prompt: requireText(input.prompt, 'prompt', STYLE_PROMPT_MAX),
  };
}

const toItem = ({ createdAt: _createdAt, ...style }: StoredStyle): StyleItem => ({ ...style, builtin: false });

export function createStylesRepo(getDb: GetDb) {
  async function customStyles(): Promise<StoredStyle[]> {
    const db = await getDb();
    const all = await transact(db, 'styles', 'readonly', (tx) => request(tx.objectStore('styles').getAll() as IDBRequest<StoredStyle[]>));
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  return {
    /** Built-in styles first, then the custom ones in creation order. */
    async list(): Promise<StyleItem[]> {
      return [...builtinItems, ...(await customStyles()).map(toItem)];
    },

    async create(input: StyleInput): Promise<StyleItem> {
      const fields = validate(input);
      const db = await getDb();
      return transact(db, 'styles', 'readwrite', async (tx) => {
        const store = tx.objectStore('styles');
        if ((await request(store.count())) >= MAX_CUSTOM_STYLES) throw new WorkspaceDataError('limit', 'styles');
        const style: StoredStyle = { id: `u:${newId(6)}`, ...fields, createdAt: nextStamp() };
        await request(store.put(style));
        return toItem(style);
      });
    },

    async update(id: string, input: StyleInput): Promise<StyleItem> {
      if (id.startsWith('builtin:')) throw new WorkspaceDataError('builtin', 'style');
      const fields = validate(input);
      const db = await getDb();
      return transact(db, 'styles', 'readwrite', async (tx) => {
        const store = tx.objectStore('styles');
        const current = await request(store.get(id) as IDBRequest<StoredStyle | undefined>);
        if (!current) throw new WorkspaceDataError('notFound', 'style');
        const style = { ...current, ...fields };
        await request(store.put(style));
        return toItem(style);
      });
    },

    async remove(id: string): Promise<void> {
      if (id.startsWith('builtin:')) throw new WorkspaceDataError('builtin', 'style');
      const db = await getDb();
      await transact(db, 'styles', 'readwrite', async (tx) => {
        const store = tx.objectStore('styles');
        if ((await request(store.count(id))) === 0) throw new WorkspaceDataError('notFound', 'style');
        await request(store.delete(id));
      });
    },

    /** Prompt text for a style id; empty for "no style". */
    async resolvePrompt(id: string): Promise<string> {
      if (!id) return '';
      const builtin = builtinItems.find((style) => style.id === id);
      if (builtin) return builtin.prompt;
      const custom = (await customStyles()).find((style) => style.id === id);
      if (!custom) throw new WorkspaceDataError('notFound', 'style');
      return custom.prompt;
    },
  };
}
