// Translating one image from start to end: read its text, then translate the text blocks.

import { translateInWorkspace } from '../client';
import { whenMissing } from '../errors';
import { NoTextError } from './errors';
import type { Region } from '../graphics';
import type { GlossaryPair } from '../prompt';
import type { WorkspaceStore } from '../store';
import { recognizeRegions } from './recognize';
import { translateRegions, type RegionRequest, type RegionTranslateOptions } from './translate';

export type PipelineStage = 'ocr' | 'translate';

export interface PipelineDeps {
  signal: AbortSignal;
  /** Called when a stage begins. */
  onStage?: (stage: PipelineStage) => void;
  /** Progress of the current stage, `done` of `total`. */
  onProgress?: (done: number, total: number) => void;
  recognize?: (blob: Blob, from: string, options: { signal: AbortSignal; onProgress: (done: number, total: number) => void }) => Promise<Region[]>;
  translate?: (request: RegionRequest, signal: AbortSignal) => Promise<string>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** The style and glossary a translation applies; one deleted since it was chosen just stops applying. */
export async function resolveContext(
  store: Pick<WorkspaceStore, 'styles' | 'glossaries'>, ids: { styleId: string; glossaryId: string },
): Promise<{ stylePrompt: string; entries: GlossaryPair[] }> {
  const [stylePrompt, entries] = await Promise.all([
    ids.styleId ? store.styles.resolvePrompt(ids.styleId).catch(whenMissing('')) : '',
    ids.glossaryId ? store.glossaries.resolveEntries(ids.glossaryId).catch(whenMissing([] as GlossaryPair[])) : [],
  ]);
  return { stylePrompt, entries };
}

/** Reads and translates every text block of an image; throws `NoTextError` when it has none. */
export async function translateImage(blob: Blob, options: RegionTranslateOptions, deps: PipelineDeps): Promise<Region[]> {
  const recognize = deps.recognize ?? recognizeRegions;
  deps.onStage?.('ocr');
  const found = await recognize(blob, options.from, { signal: deps.signal, onProgress: (done, total) => deps.onProgress?.(done, total) });
  deps.signal.throwIfAborted();
  if (found.length === 0) throw new NoTextError();
  return translateFound(found, options, deps);
}

/** Translates regions that were already found; `indices` limits which ones. */
export async function translateFound(
  regions: readonly Region[], options: RegionTranslateOptions, deps: PipelineDeps, indices?: readonly number[],
): Promise<Region[]> {
  const translate = deps.translate ?? ((request: RegionRequest, signal: AbortSignal) => translateInWorkspace(request, { signal }));
  deps.onStage?.('translate');
  return translateRegions(regions, options, {
    translate, signal: deps.signal, onProgress: deps.onProgress, sleep: deps.sleep,
  }, indices);
}
