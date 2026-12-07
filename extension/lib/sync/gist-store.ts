import { z } from 'zod';
import { BackupError } from '../backup/errors';
import { canonical, sha256 } from '../backup/compare';
import { responseError } from '../backup/github';
import { assertSyncPermissions } from '../backup/permissions';

const API = 'https://api.github.com';
export const SYNC_GIST_DESCRIPTION = 'TapTranslate sync';
/** A gist cannot be empty, so this file also marks the layout version. */
const META_FILE = 'tt.meta.json';
const ITEM_FILE = /^tt-[0-9a-f]{32}\.json$/;
const MAX_LIST_PAGES = 5;

const idSchema = z.string().regex(/^[a-f0-9]{1,64}$/i);
const listSchema = z.array(z.object({
  id: idSchema, public: z.boolean(), description: z.string().nullable(), created_at: z.string().datetime(),
}));
const gistSchema = z.object({
  id: idSchema,
  files: z.record(z.object({ content: z.string().optional(), truncated: z.boolean().optional() })),
});
const itemSchema = z.object({ n: z.string(), v: z.unknown() });

/** Item names are free text (provider ids, hosts), so files are named by a hash of the item name. */
async function fileName(name: string): Promise<string> {
  return `tt-${(await sha256(new TextEncoder().encode(name))).slice(0, 32)}.json`;
}

/** The sync items live in one secret gist, one file per item, so a push only touches what changed. */
export class SyncGist {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch) {}

  private async request(method: string, path: string, body?: object): Promise<unknown> {
    await assertSyncPermissions();
    let response: Response;
    try {
      const fetcher = this.fetcher;
      response = await fetcher(`${API}${path}`, {
        method, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000),
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new BackupError('NETWORK'); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw responseError(response);
    }
    if (response.status === 204) return undefined;
    try { return await response.json(); } catch { throw new BackupError('INVALID'); }
  }

  async login(): Promise<string> {
    const parsed = z.object({ login: z.string().min(1) }).safeParse(await this.request('GET', '/user'));
    if (!parsed.success) throw new BackupError('INVALID');
    return parsed.data.login;
  }

  /** The oldest secret gist with the sync description, so devices that raced to create one agree. */
  async find(): Promise<string | undefined> {
    let oldest: { id: string; created: string } | undefined;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
      const parsed = listSchema.safeParse(await this.request('GET', `/gists?per_page=100&page=${page}`));
      if (!parsed.success) throw new BackupError('INVALID');
      for (const gist of parsed.data) {
        if (gist.public || gist.description !== SYNC_GIST_DESCRIPTION) continue;
        if (!oldest || gist.created_at < oldest.created) oldest = { id: gist.id, created: gist.created_at };
      }
      if (parsed.data.length < 100) break;
    }
    return oldest?.id;
  }

  /** Creates the gist, then yields to an older one if another device created its own at the same time. */
  async create(): Promise<string> {
    const created = z.object({ id: idSchema }).safeParse(await this.request('POST', '/gists', {
      public: false, description: SYNC_GIST_DESCRIPTION, files: { [META_FILE]: { content: JSON.stringify({ v: 1 }) } },
    }));
    if (!created.success) throw new BackupError('INVALID');
    const canonicalId = await this.find();
    if (canonicalId && canonicalId !== created.data.id) {
      await this.request('DELETE', `/gists/${created.data.id}`).catch(() => undefined);
      return canonicalId;
    }
    return created.data.id;
  }

  /** Throws BackupError('NOT_FOUND') when the gist no longer exists. */
  async read(id: string): Promise<Map<string, unknown>> {
    const parsed = gistSchema.safeParse(await this.request('GET', `/gists/${idSchema.parse(id)}`));
    if (!parsed.success) throw new BackupError('INVALID');
    const items = new Map<string, unknown>();
    for (const [file, { content, truncated }] of Object.entries(parsed.data.files)) {
      if (!ITEM_FILE.test(file)) continue;
      if (truncated || content === undefined) throw new BackupError('TOO_LARGE');
      let item: z.infer<typeof itemSchema>;
      try { item = itemSchema.parse(JSON.parse(content)); } catch { continue; }
      if (file === await fileName(item.n)) items.set(item.n, item.v);
    }
    return items;
  }

  /** Deletes the gist for good; callers treat BackupError('NOT_FOUND') as already gone. */
  async remove(id: string): Promise<void> {
    await this.request('DELETE', `/gists/${idSchema.parse(id)}`);
  }

  async update(id: string, writes: Map<string, unknown>, removes: string[]): Promise<void> {
    const files: Record<string, { content: string } | null> = {};
    for (const [name, value] of writes) files[await fileName(name)] = { content: canonical({ n: name, v: value }) };
    for (const name of removes) files[await fileName(name)] = null;
    await this.request('PATCH', `/gists/${idSchema.parse(id)}`, { files });
  }
}
