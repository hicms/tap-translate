import { useCallback, useEffect, useRef, useState } from 'react';
import { isActiveStatus, type DocParagraph, type DocRecord } from '../../../lib/workspace/docs';
import { workspaceStore } from '../../../lib/workspace/store';

const POLL_MS = 1000;

interface State {
  doc: DocRecord | null;
  paragraphs: DocParagraph[];
  loading: boolean;
  error: unknown;
}

/** One document and its paragraphs, refreshed while the queue is working on it. */
export function useDoc(id: string) {
  const [state, setState] = useState<State>({ doc: null, paragraphs: [], loading: true, error: null });
  /** Hand edits not yet confirmed by a reload, so a refresh in between cannot bring the old text back. */
  const pending = useRef(new Map<number, string>());
  const loadedAt = useRef<number | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const doc = await workspaceStore.docs.get(id);
      if (!alive.current) return;
      if (!doc) {
        setState({ doc: null, paragraphs: [], loading: false, error: null });
        return;
      }
      // Paragraphs are read again only when the record says something changed; the record is cheap to read.
      const paragraphs = loadedAt.current === doc.updatedAt ? null : await workspaceStore.docs.paragraphs(id);
      if (!alive.current) return;
      if (paragraphs) loadedAt.current = doc.updatedAt;
      setState((current) => ({
        doc,
        paragraphs: paragraphs ? paragraphs.map((p) => (pending.current.has(p.idx) ? { ...p, dst: pending.current.get(p.idx)! } : p)) : current.paragraphs,
        loading: false,
        error: null,
      }));
    } catch (error) {
      if (alive.current) setState((current) => ({ ...current, loading: false, error }));
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    loadedAt.current = null;
    pending.current.clear();
    setState({ doc: null, paragraphs: [], loading: true, error: null });
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const active = state.doc !== null && isActiveStatus(state.doc.status);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

  /** Shows the new text at once and puts the old text back if saving fails. */
  const editParagraph = useCallback(async (idx: number, dst: string) => {
    let previous = '';
    pending.current.set(idx, dst);
    setState((current) => ({
      ...current,
      paragraphs: current.paragraphs.map((p) => {
        if (p.idx !== idx) return p;
        previous = p.dst;
        return { ...p, dst };
      }),
    }));
    try {
      await workspaceStore.docs.editParagraph(id, idx, dst);
      loadedAt.current = null;
    } catch (error) {
      setState((current) => ({ ...current, paragraphs: current.paragraphs.map((p) => (p.idx === idx ? { ...p, dst: previous } : p)) }));
      throw error;
    } finally {
      pending.current.delete(idx);
    }
  }, [id]);

  return { ...state, reload: load, editParagraph };
}
