// Translates documents paragraph by paragraph, saving each result as it arrives. The queue lives in a
// workspace page and keeps no state of its own: progress, failures and the "which run is current" counter
// are in IndexedDB, so a closed page, a crash or a second tab can pick the work up where it stopped.

import { isAbortError, toUserFacingError } from '../errors';
import type { Settings } from '../types';
import type { translateInWorkspace } from './client';
import type { DocParagraph, DocRecord } from './docs';
import { WorkspaceDataError } from './errors';
import { resolveEngine, type WorkspaceEngine } from './engine';
import { pickGlossary, type GlossaryPair } from './prompt';
import type { WorkspaceStore } from './store';

export const DOC_PARALLEL = 3;
const RETRIES = 2;
const RETRY_DELAY_MS = 1500;

export type ParagraphRequest = Parameters<typeof translateInWorkspace>[0];

export interface DocQueueDeps {
  store: Pick<WorkspaceStore, 'docs' | 'styles' | 'glossaries'>;
  getSettings: () => Promise<Settings>;
  translate: (request: ParagraphRequest, signal: AbortSignal) => Promise<string>;
  hasPermission: (apiBases: string[]) => Promise<boolean>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  parallel?: number;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/** A style or glossary deleted since the document was started simply stops applying. */
const whenMissing = <T,>(fallback: T) => (error: unknown): T => {
  if (error instanceof WorkspaceDataError && error.code === 'notFound') return fallback;
  throw error;
};

const MARKDOWN_PREFIX = /^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*/;

/** Markdown markers are kept out of the translation and put back on the same lines afterwards. */
export function stripMarkdown(text: string): { body: string; prefixes: string[] } {
  const prefixes: string[] = [];
  const body = text.split('\n').map((line) => {
    const prefix = MARKDOWN_PREFIX.exec(line)![0];
    prefixes.push(prefix);
    return line.slice(prefix.length);
  }).join('\n');
  return { body, prefixes };
}

export function restoreMarkdown(translated: string, prefixes: readonly string[]): string {
  const lines = translated.split('\n');
  if (lines.length === prefixes.length) return lines.map((line, index) => prefixes[index]! + line).join('\n');
  return prefixes[0]! + translated;
}

export function createDocQueue(deps: DocQueueDeps) {
  const { store } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  const parallel = deps.parallel ?? DOC_PARALLEL;
  /** Stops of the documents being worked on, so a page can cut one short (removed, restarted). */
  const running = new Map<string, AbortController>();
  let kicked = false;
  let wake: (() => void) | null = null;

  async function pickEngine(doc: DocRecord): Promise<WorkspaceEngine | null> {
    const settings = await deps.getSettings();
    try {
      return resolveEngine(settings, doc.providerId, doc.modelId);
    } catch {
      // The engine the document was started with is gone; the default one stands in for it.
    }
    try {
      return resolveEngine(settings);
    } catch {
      return null;
    }
  }

  async function translateOne(
    paragraph: DocParagraph, doc: DocRecord, engine: WorkspaceEngine, context: { stylePrompt: string; entries: GlossaryPair[] }, signal: AbortSignal,
  ): Promise<string> {
    const markdown = doc.ext === 'md' ? stripMarkdown(paragraph.src) : null;
    const text = markdown?.body ?? paragraph.src;
    if (!text.trim()) return paragraph.src;
    const request: ParagraphRequest = {
      text, from: doc.from, to: doc.to, mode: 'standard', stylePrompt: context.stylePrompt,
      // Only the terms this paragraph can use cross the port; the worker would drop the rest anyway.
      entries: pickGlossary(context.entries, text), stream: false,
      providerId: engine.providerId, modelId: engine.modelId,
    };
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await deps.translate(request, signal);
        return markdown ? restoreMarkdown(result, markdown.prefixes) : result;
      } catch (error) {
        if (signal.aborted || isAbortError(error)) throw error;
        if (attempt >= RETRIES || !toUserFacingError(error).retryable) throw error;
        await sleep(RETRY_DELAY_MS * (attempt + 1), signal);
        if (signal.aborted) throw error;
      }
    }
  }

  async function process(doc: DocRecord): Promise<void> {
    const fail = (code: string, detail: string) => store.docs.fail(doc.id, doc.run, code, detail);
    const engine = await pickEngine(doc);
    if (!engine) return fail('CONFIG_REQUIRED', '');
    if (!await deps.hasPermission([engine.apiBase])) return fail('PERMISSION_REQUIRED', '');

    const [stylePrompt, entries] = await Promise.all([
      doc.styleId ? store.styles.resolvePrompt(doc.styleId).catch(whenMissing('')) : '',
      doc.glossaryId ? store.glossaries.resolveEntries(doc.glossaryId).catch(whenMissing([] as GlossaryPair[])) : [],
    ]);
    const pending = await store.docs.pending(doc.id);

    const controller = new AbortController();
    running.set(doc.id, controller);
    let failure: unknown = null;
    let superseded = false;
    let next = 0;
    const worker = async () => {
      while (!controller.signal.aborted) {
        const paragraph = pending[next++];
        if (!paragraph) return;
        try {
          const dst = await translateOne(paragraph, doc, engine, { stylePrompt, entries }, controller.signal);
          if (!await store.docs.completeParagraph(doc.id, paragraph.idx, dst, doc.run)) {
            superseded = true;
            controller.abort();
          }
        } catch (error) {
          if (controller.signal.aborted || isAbortError(error)) return;
          failure ??= error;
          controller.abort();
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(parallel, pending.length) }, worker));
    } finally {
      running.delete(doc.id);
    }

    if (failure !== null) {
      const user = toUserFacingError(failure);
      await fail(user.code, user.detail ?? '');
      return;
    }
    // Stopped from outside (page closing, document removed or restarted): the new state is not ours to change.
    if (superseded || controller.signal.aborted) return;
    await store.docs.finish(doc.id, doc.run);
  }

  return {
    /** Works through the queue until `signal` aborts. Only one page at a time should run it. */
    async run(signal: AbortSignal): Promise<void> {
      await store.docs.resetProcessing();
      const stop = () => {
        for (const controller of running.values()) controller.abort();
        wake?.();
      };
      signal.addEventListener('abort', stop, { once: true });
      try {
        while (!signal.aborted) {
          kicked = false;
          const doc = await store.docs.claim();
          if (doc) {
            await process(doc).catch((error: unknown) => {
              console.error('[TapTranslate] document translation failed:', error);
              return store.docs.fail(doc.id, doc.run, 'UNKNOWN', '');
            });
            continue;
          }
          if (kicked) continue;
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (signal.aborted) resolve();
          });
          wake = null;
        }
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },

    /** Tells a waiting queue that new work is in the store. */
    kick(): void {
      kicked = true;
      wake?.();
    },

    /** Stops the translation of one document right away, e.g. because it is being removed or restarted. */
    cancel(docId: string): void {
      running.get(docId)?.abort();
    },
  };
}

export type DocQueue = ReturnType<typeof createDocQueue>;
