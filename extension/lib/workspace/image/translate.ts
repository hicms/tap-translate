// Translates the text of image regions: one request per region, a few at a time, in the order of the regions.

import { isAbortError } from '../../errors';
import type { translateInWorkspace } from '../client';
import type { Region } from '../graphics';
import { pickGlossary, type GlossaryPair } from '../prompt';
import { withRetries, type Sleep } from '../retry';

export const REGION_PARALLEL = 3;

export type RegionRequest = Parameters<typeof translateInWorkspace>[0];

export interface RegionTranslateOptions {
  from: string;
  to: string;
  providerId: string;
  modelId: string;
  stylePrompt: string;
  entries: readonly GlossaryPair[];
}

export interface RegionTranslateDeps {
  translate: (request: RegionRequest, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  sleep?: Sleep;
  parallel?: number;
}

/**
 * Translates the regions at `indices` (all by default) and returns new regions; the others are kept as they are.
 * Regions without source text are skipped. The first failure stops the rest and is thrown.
 */
export async function translateRegions(
  regions: readonly Region[], options: RegionTranslateOptions, deps: RegionTranslateDeps, indices?: readonly number[],
): Promise<Region[]> {
  const todo = (indices ?? regions.map((_, index) => index)).filter((index) => regions[index]?.src.trim());
  const next = regions.slice();
  if (todo.length === 0) return next;

  const inner = new AbortController();
  const relay = () => inner.abort();
  if (deps.signal.aborted) inner.abort();
  else deps.signal.addEventListener('abort', relay, { once: true });

  let failure: unknown = null;
  let cursor = 0;
  let done = 0;
  deps.onProgress?.(0, todo.length);
  const worker = async () => {
    while (!inner.signal.aborted) {
      const index = todo[cursor++];
      if (index === undefined) return;
      const source = regions[index]!.src;
      const request: RegionRequest = {
        text: source, from: options.from, to: options.to, mode: 'standard', stylePrompt: options.stylePrompt,
        entries: pickGlossary(options.entries, source), stream: false,
        providerId: options.providerId, modelId: options.modelId,
      };
      try {
        const dst = await withRetries(() => deps.translate(request, inner.signal), inner.signal, deps.sleep);
        next[index] = { ...regions[index]!, dst };
        done += 1;
        deps.onProgress?.(done, todo.length);
      } catch (error) {
        if (inner.signal.aborted || isAbortError(error)) return;
        failure ??= error;
        inner.abort();
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(deps.parallel ?? REGION_PARALLEL, todo.length) }, worker));
  } finally {
    deps.signal.removeEventListener('abort', relay);
  }
  if (failure !== null) throw failure;
  if (deps.signal.aborted) throw new DOMException('Aborted', 'AbortError');
  return next;
}
