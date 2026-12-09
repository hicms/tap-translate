// Image translation projects. A single image is a one-page project; a multi-image project has up to 100 pages.
// Each page keeps its image (a Blob, in its own store so listing pages never loads pixels) and its text regions.
// Finished pages keep a history record of the project up to date.

import { addHistoryIn, removeHistoryByRefIn, type HistoryItem, type Page, type PageQuery } from './history';
import { request, transact } from './db';
import { requireText, WorkspaceDataError } from './errors';
import { excerpt } from './format';
import { newId, nextStamp } from './ids';
import { isLanguageCode } from './languages';

export const MAX_GRAPHIC_PAGES = 100;
export const MAX_REGIONS = 500;
export const MAX_REGION_TEXT = 5000;
export const MAX_GRAPHIC_TITLE = 100;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const HISTORY_PREVIEW_REGIONS = 5;
const HISTORY_PREVIEW_CHARS = 200;

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
  dst: string;
}

export const PAGE_STATUSES = ['pending', 'done', 'failed'] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

export interface GraphicProject {
  id: string;
  title: string;
  /** One image translated on its own, as opposed to a project of several pages. */
  single: boolean;
  from: string;
  to: string;
  createdAt: number;
  updatedAt: number;
}

export interface GraphicPage {
  id: string;
  projectId: string;
  idx: number;
  width: number;
  height: number;
  status: PageStatus;
  regions: Region[];
  createdAt: number;
}

export interface GraphicSummary extends GraphicProject {
  pageCount: number;
  /** The page whose image stands for the project. */
  coverPageId: string | null;
}

export interface GraphicImage {
  pageId: string;
  blob: Blob;
}

type GetDb = () => Promise<IDBDatabase>;

const PROJECTS = 'graphics';
const PAGES = 'graphicPages';
const IMAGES = 'graphicImages';

const pagesOf = (tx: IDBTransaction, projectId: string) => (
  request(tx.objectStore(PAGES).index('projectId').getAll(projectId) as IDBRequest<GraphicPage[]>)
    .then((pages) => pages.sort((a, b) => a.idx - b.idx))
);

async function loadProject(tx: IDBTransaction, id: string): Promise<GraphicProject> {
  const project = await request(tx.objectStore(PROJECTS).get(id) as IDBRequest<GraphicProject | undefined>);
  if (!project) throw new WorkspaceDataError('notFound', 'graphic');
  return project;
}

function requireLanguages(from: string, to: string): void {
  if (!isLanguageCode(to)) throw new WorkspaceDataError('invalid', 'to');
  if (from !== 'auto' && !isLanguageCode(from)) throw new WorkspaceDataError('invalid', 'from');
}

const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const clip = (value: unknown): string => (typeof value === 'string' ? value.slice(0, MAX_REGION_TEXT) : '');

/** Regions as stored: numbers are finite and texts are cut to the limit. */
export function cleanRegions(regions: readonly Region[]): Region[] {
  if (!Array.isArray(regions) || regions.length > MAX_REGIONS) throw new WorkspaceDataError('limit', 'regions');
  return regions.map((region) => ({
    x: finite(region.x), y: finite(region.y), w: finite(region.w), h: finite(region.h),
    src: clip(region.src), dst: clip(region.dst),
  }));
}

/** The record that stands for a project in the history: the first regions' original text and translation. */
async function refreshHistory(tx: IDBTransaction, project: GraphicProject): Promise<void> {
  const done = (await pagesOf(tx, project.id)).filter((page) => page.status === 'done');
  const regions = done.flatMap((page) => page.regions).slice(0, HISTORY_PREVIEW_REGIONS);
  const join = (field: 'src' | 'dst') => excerpt(regions.map((region) => region[field]).filter(Boolean).join(' '), HISTORY_PREVIEW_CHARS);
  await removeHistoryByRefIn(tx, project.id);
  await addHistoryIn(tx, {
    type: project.single ? 'image' : 'graphic',
    src: join('src') || project.title,
    dst: join('dst') || project.title,
    from: project.from, to: project.to, model: '', refId: project.id,
  } satisfies Omit<HistoryItem, 'id' | 'createdAt'>);
}

const STORES = [PROJECTS, PAGES, IMAGES, 'history'];

export function createGraphicsRepo(getDb: GetDb) {
  return {
    async create(input: { title: string; from: string; to: string; single: boolean }): Promise<GraphicProject> {
      requireLanguages(input.from, input.to);
      const title = requireText(input.title, 'title', MAX_GRAPHIC_TITLE);
      const stamp = nextStamp();
      const project: GraphicProject = {
        id: newId(8), title, single: input.single, from: input.from, to: input.to, createdAt: stamp, updatedAt: stamp,
      };
      const db = await getDb();
      await transact(db, PROJECTS, 'readwrite', (tx) => request(tx.objectStore(PROJECTS).put(project)));
      return project;
    },

    /** Newest edited first; `q` matches the title. */
    async list(query: PageQuery & { single?: boolean } = {}): Promise<Page<GraphicSummary>> {
      const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)));
      const offset = (Math.max(1, Math.floor(query.page ?? 1)) - 1) * pageSize;
      const needle = query.q?.trim().toLowerCase() ?? '';
      const db = await getDb();
      const all = await transact(db, [PROJECTS, PAGES], 'readonly', async (tx) => {
        const projects = await request(tx.objectStore(PROJECTS).getAll() as IDBRequest<GraphicProject[]>);
        const pages = await request(tx.objectStore(PAGES).getAll() as IDBRequest<GraphicPage[]>);
        const byProject = new Map<string, GraphicPage[]>();
        for (const page of pages) byProject.set(page.projectId, [...(byProject.get(page.projectId) ?? []), page]);
        return projects
          .filter((project) => (query.single === undefined || project.single === query.single) && project.title.toLowerCase().includes(needle))
          .map((project): GraphicSummary => {
            const own = (byProject.get(project.id) ?? []).sort((a, b) => a.idx - b.idx);
            return { ...project, pageCount: own.length, coverPageId: own[0]?.id ?? null };
          })
          .sort((a, b) => b.updatedAt - a.updatedAt);
      });
      return { items: all.slice(offset, offset + pageSize), total: all.length };
    },

    async get(id: string): Promise<{ project: GraphicProject; pages: GraphicPage[] }> {
      const db = await getDb();
      return transact(db, [PROJECTS, PAGES], 'readonly', async (tx) => ({
        project: await loadProject(tx, id),
        pages: await pagesOf(tx, id),
      }));
    },

    async rename(id: string, title: string): Promise<GraphicProject> {
      const clean = requireText(title, 'title', MAX_GRAPHIC_TITLE);
      const db = await getDb();
      return transact(db, STORES, 'readwrite', async (tx) => {
        const project = { ...(await loadProject(tx, id)), title: clean, updatedAt: nextStamp() };
        await request(tx.objectStore(PROJECTS).put(project));
        const history = await request(tx.objectStore('history').getAll() as IDBRequest<HistoryItem[]>);
        if (history.some((item) => item.refId === id)) await refreshHistory(tx, project);
        return project;
      });
    },

    async setLanguages(id: string, change: { from?: string; to?: string }): Promise<GraphicProject> {
      const db = await getDb();
      return transact(db, PROJECTS, 'readwrite', async (tx) => {
        const current = await loadProject(tx, id);
        const project = { ...current, from: change.from ?? current.from, to: change.to ?? current.to };
        requireLanguages(project.from, project.to);
        await request(tx.objectStore(PROJECTS).put(project));
        return project;
      });
    },

    async remove(id: string): Promise<void> {
      const db = await getDb();
      await transact(db, STORES, 'readwrite', async (tx) => {
        await loadProject(tx, id);
        const pages = await pagesOf(tx, id);
        await Promise.all([
          ...pages.map((page) => request(tx.objectStore(PAGES).delete(page.id))),
          ...pages.map((page) => request(tx.objectStore(IMAGES).delete(page.id))),
          request(tx.objectStore(PROJECTS).delete(id)),
          removeHistoryByRefIn(tx, id),
        ]);
      });
    },

    async addPage(projectId: string, input: { blob: Blob; width: number; height: number }): Promise<GraphicPage> {
      if (!(IMAGE_TYPES as readonly string[]).includes(input.blob.type)) throw new WorkspaceDataError('invalid', 'image');
      if (input.blob.size > MAX_IMAGE_BYTES) throw new WorkspaceDataError('limit', 'image');
      const [width, height] = [Math.round(input.width), Math.round(input.height)];
      if (!(width > 0 && width <= 100000 && height > 0 && height <= 100000)) throw new WorkspaceDataError('invalid', 'size');
      const db = await getDb();
      return transact(db, [PROJECTS, PAGES, IMAGES], 'readwrite', async (tx) => {
        const project = await loadProject(tx, projectId);
        const pages = await pagesOf(tx, projectId);
        if (pages.length >= MAX_GRAPHIC_PAGES) throw new WorkspaceDataError('limit', 'pages');
        const page: GraphicPage = {
          id: newId(8), projectId, idx: (pages.at(-1)?.idx ?? -1) + 1, width, height,
          status: 'pending', regions: [], createdAt: nextStamp(),
        };
        await request(tx.objectStore(PAGES).put(page));
        await request(tx.objectStore(IMAGES).put({ pageId: page.id, blob: input.blob } satisfies GraphicImage));
        await request(tx.objectStore(PROJECTS).put({ ...project, updatedAt: nextStamp() }));
        return page;
      });
    },

    /** Saves a page's regions and status; a finished page refreshes the project's history record. */
    async savePage(projectId: string, pageId: string, input: { regions: readonly Region[]; status: PageStatus }): Promise<GraphicPage> {
      if (!(PAGE_STATUSES as readonly string[]).includes(input.status)) throw new WorkspaceDataError('invalid', 'status');
      const regions = cleanRegions(input.regions);
      const db = await getDb();
      return transact(db, STORES, 'readwrite', async (tx) => {
        const project = await loadProject(tx, projectId);
        const current = await request(tx.objectStore(PAGES).get(pageId) as IDBRequest<GraphicPage | undefined>);
        if (!current || current.projectId !== projectId) throw new WorkspaceDataError('notFound', 'page');
        const page: GraphicPage = { ...current, regions, status: input.status };
        await request(tx.objectStore(PAGES).put(page));
        const touched = { ...project, updatedAt: nextStamp() };
        await request(tx.objectStore(PROJECTS).put(touched));
        if (page.status === 'done') await refreshHistory(tx, touched);
        return page;
      });
    },

    async removePage(projectId: string, pageId: string): Promise<void> {
      const db = await getDb();
      await transact(db, [PROJECTS, PAGES, IMAGES], 'readwrite', async (tx) => {
        const project = await loadProject(tx, projectId);
        const pages = await pagesOf(tx, projectId);
        if (!pages.some((page) => page.id === pageId)) throw new WorkspaceDataError('notFound', 'page');
        await request(tx.objectStore(PAGES).delete(pageId));
        await request(tx.objectStore(IMAGES).delete(pageId));
        const rest = pages.filter((page) => page.id !== pageId);
        await Promise.all(rest.map((page, idx) => (page.idx === idx ? null : request(tx.objectStore(PAGES).put({ ...page, idx })))));
        await request(tx.objectStore(PROJECTS).put({ ...project, updatedAt: nextStamp() }));
      });
    },

    async image(pageId: string): Promise<Blob | null> {
      const db = await getDb();
      const stored = await transact(db, IMAGES, 'readonly', (tx) => (
        request(tx.objectStore(IMAGES).get(pageId) as IDBRequest<GraphicImage | undefined>)
      ));
      return stored?.blob ?? null;
    },
  };
}
