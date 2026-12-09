import { useCallback, useEffect, useRef, useState } from 'react';
import type { GraphicPage, GraphicProject, PageStatus, Region } from '../../../lib/workspace/graphics';
import { workspaceStore } from '../../../lib/workspace/store';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';

const SAVE_DELAY_MS = 900;

/** A page with typed-in translations counts as done, as it would after a run. */
const statusAfterEdit = (page: GraphicPage): PageStatus => (
  page.status === 'pending' && page.regions.some((region) => region.dst.trim()) ? 'done' : page.status
);

export type ProjectState =
  | { phase: 'loading' }
  | { phase: 'failed'; error: unknown }
  | { phase: 'ready'; project: GraphicProject; pages: GraphicPage[] };

/**
 * A saved image project: its pages, and edits to their text blocks that are written a moment after the last
 * change, and once more when the page is left.
 */
export function useGraphicProject(id: string) {
  const notify = useNotify();
  const errorText = useErrorText();
  const [state, setState] = useState<ProjectState>({ phase: 'loading' });
  const pagesRef = useRef<GraphicPage[]>([]);
  const dirty = useRef(new Set<string>());
  if (state.phase === 'ready') pagesRef.current = state.pages;

  useEffect(() => {
    let alive = true;
    setState({ phase: 'loading' });
    workspaceStore.graphics.get(id).then(
      ({ project, pages }) => alive && setState({ phase: 'ready', project, pages }),
      (error: unknown) => alive && setState({ phase: 'failed', error }),
    );
    return () => {
      alive = false;
    };
  }, [id]);

  const setPages = useCallback((change: (pages: GraphicPage[]) => GraphicPage[]) => {
    setState((current) => (current.phase === 'ready' ? { ...current, pages: change(current.pages) } : current));
  }, []);

  const patchPage = useCallback((pageId: string, patch: Partial<GraphicPage>) => {
    setPages((pages) => pages.map((page) => (page.id === pageId ? { ...page, ...patch } : page)));
  }, [setPages]);

  /** Writes every page edited since the last write. */
  const flush = useCallback(async () => {
    const ids = [...dirty.current];
    dirty.current.clear();
    for (const pageId of ids) {
      const page = pagesRef.current.find((item) => item.id === pageId);
      if (!page) continue;
      const status = statusAfterEdit(page);
      try {
        await workspaceStore.graphics.savePage(id, pageId, { regions: page.regions, status });
        if (status !== page.status) patchPage(pageId, { status });
      } catch (error) {
        dirty.current.add(pageId);
        notify.error(errorText(error));
      }
    }
  }, [id, patchPage, notify, errorText]);

  const flushRef = useRef(flush);
  flushRef.current = flush;
  const pages = state.phase === 'ready' ? state.pages : null;
  useEffect(() => {
    if (!dirty.current.size) return;
    const timer = setTimeout(() => void flushRef.current(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pages]);
  useEffect(() => () => {
    if (dirty.current.size) void flushRef.current();
  }, []);

  /** Replaces the text blocks of a page; they are saved with the next write. */
  const editRegions = useCallback((pageId: string, change: (regions: Region[]) => Region[]) => {
    dirty.current.add(pageId);
    setPages((all) => all.map((page) => (page.id === pageId ? { ...page, regions: change(page.regions) } : page)));
  }, [setPages]);

  /** Stores the result of a run for a page now, instead of waiting for the next write. */
  const saveResult = useCallback(async (pageId: string, regions: Region[], status: PageStatus) => {
    dirty.current.delete(pageId);
    patchPage(pageId, { regions, status });
    await workspaceStore.graphics.savePage(id, pageId, { regions, status });
  }, [id, patchPage]);

  const appendPage = useCallback((page: GraphicPage) => setPages((all) => [...all, page]), [setPages]);

  const removePage = useCallback(async (pageId: string) => {
    dirty.current.delete(pageId);
    await workspaceStore.graphics.removePage(id, pageId);
    setPages((all) => all.filter((page) => page.id !== pageId).map((page, idx) => ({ ...page, idx })));
  }, [id, setPages]);

  const updateProject = useCallback((patch: Partial<GraphicProject>) => {
    setState((current) => (current.phase === 'ready' ? { ...current, project: { ...current.project, ...patch } } : current));
  }, []);

  return { state, pagesRef, flush, editRegions, saveResult, patchPage, appendPage, removePage, updateProject };
}
