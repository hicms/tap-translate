import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, TapTranslateError } from '../../../lib/errors';
import { WorkspaceDataError } from '../../../lib/workspace/errors';
import type { Region } from '../../../lib/workspace/graphics';
import { NoTextError } from '../../../lib/workspace/image/errors';
import { resolveContext, translateFound, translateImage, type PipelineDeps, type PipelineStage } from '../../../lib/workspace/image/pipeline';
import { recognizeRegions } from '../../../lib/workspace/image/recognize';
import type { RegionTranslateOptions } from '../../../lib/workspace/image/translate';
import { workspaceStore } from '../../../lib/workspace/store';
import { useEngineAccess } from '../components/use-engine-access';
import type { ChosenOptions } from '../docs/use-doc-options';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import type { DrawnBox } from './overlay-viewer';
import { useOcrModels } from './use-ocr-models';

export interface RunProgress {
  stage: PipelineStage;
  done: number;
  total: number;
}

/** One page of a project to read and translate, or to translate again from the text already read. */
export interface PageJob {
  id: string;
  regions: readonly Region[];
  /** Read the text of the image first; otherwise the page's own blocks are translated again. */
  read: boolean;
  load: () => Promise<Blob | null>;
}

export type PageOutcome = { id: string; regions: Region[] } | { id: string; error: unknown };

export interface PagesSummary {
  done: number;
  failed: number;
  /** Pages whose image holds no text. */
  empty: number;
  cancelled: boolean;
}

export interface BatchProgress {
  id: string;
  done: number;
  total: number;
}

const NO_INDICES: ReadonlySet<number> = new Set();

async function translateOptions(chosen: ChosenOptions): Promise<RegionTranslateOptions> {
  const { stylePrompt, entries } = await resolveContext(workspaceStore, chosen);
  return { from: chosen.from, to: chosen.to, providerId: chosen.engine.providerId, modelId: chosen.engine.modelId, stylePrompt, entries };
}

/**
 * Reading and translating the text of images, one job at a time. Each method asks for the API host first (so it must
 * be the first thing a click handler does), then for the recognition models when it reads an image, and answers null
 * after telling the user when it could not finish.
 */
export function useGraphicRunner() {
  const withAccess = useEngineAccess();
  const notify = useNotify();
  const errorText = useErrorText();
  const models = useOcrModels();
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [batch, setBatch] = useState<BatchProgress | null>(null);
  const [busyIndices, setBusyIndices] = useState<ReadonlySet<number>>(NO_INDICES);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);
  const cancel = useCallback(() => controller.current?.abort(), []);

  const job = useCallback(async <T,>(chosen: ChosenOptions, work: (deps: PipelineDeps, options: RegionTranslateOptions) => Promise<T | null>, indices?: ReadonlySet<number>) => {
    setRunning(true);
    if (indices) setBusyIndices(indices);
    try {
      return await withAccess(chosen.engine.providerId, chosen.engine.modelId, async () => {
        const options = await translateOptions(chosen);
        const current = new AbortController();
        controller.current = current;
        const deps: PipelineDeps = {
          signal: current.signal,
          onStage: (stage) => setProgress({ stage, done: 0, total: 0 }),
          onProgress: (done, total) => setProgress((state) => (state ? { ...state, done, total } : state)),
        };
        try {
          return await work(deps, options);
        } catch (error) {
          if (current.signal.aborted || isAbortError(error)) return null;
          throw error;
        } finally {
          if (controller.current === current) controller.current = null;
        }
      });
    } finally {
      setRunning(false);
      setProgress(null);
      setBatch(null);
      setBusyIndices(NO_INDICES);
    }
  }, [withAccess]);

  /** Pages one after another; a page that fails is reported to `onPage` and the rest go on. */
  const pages = (jobs: readonly PageJob[], chosen: ChosenOptions, onPage: (outcome: PageOutcome) => void | Promise<void>) => (
    job(chosen, async (deps, options): Promise<PagesSummary | null> => {
      if (jobs.some((item) => item.read) && !(await models.ensure())) return null;
      const summary: PagesSummary = { done: 0, failed: 0, empty: 0, cancelled: false };
      let firstError: unknown;
      for (const [index, item] of jobs.entries()) {
        if (deps.signal.aborted) break;
        setBatch({ id: item.id, done: index, total: jobs.length });
        try {
          let regions: Region[];
          if (item.read) {
            const blob = await item.load();
            if (!blob) throw new WorkspaceDataError('notFound', 'image');
            regions = await translateImage(blob, options, deps).catch((error: unknown) => {
              if (!(error instanceof NoTextError)) throw error;
              summary.empty += 1;
              return [];
            });
          } else {
            regions = await translateFound(item.regions, options, deps);
          }
          deps.signal.throwIfAborted();
          await onPage({ id: item.id, regions });
          summary.done += 1;
        } catch (error) {
          if (deps.signal.aborted || isAbortError(error)) break;
          summary.failed += 1;
          firstError ??= error;
          await onPage({ id: item.id, error });
          // A rejected key fails every remaining page the same way.
          if (error instanceof TapTranslateError && error.code === 'AUTH_INVALID') break;
        }
      }
      summary.cancelled = deps.signal.aborted;
      if (firstError !== undefined) notify.error(errorText(firstError));
      return summary;
    })
  );

  return {
    models: { installed: models.installed, remove: models.remove },
    dialog: models.dialog,
    busy: running,
    progress,
    batch,
    pages,
    busyIndices,
    cancel,

    /** Every text block of the image, translated. */
    readAndTranslate: (blob: Blob, chosen: ChosenOptions): Promise<Region[] | null> => job(chosen, async (deps, options) => {
      if (!(await models.ensure())) return null;
      return translateImage(blob, options, deps);
    }),

    /** Translates the blocks at `indices` (all by default) of regions that were already read. */
    translate: (regions: readonly Region[], chosen: ChosenOptions, indices?: readonly number[]): Promise<Region[] | null> => (
      job(chosen, (deps, options) => translateFound(regions, options, deps, indices), indices ? new Set(indices) : undefined)
    ),

    /** The text inside a frame drawn on the image as one translated block. */
    readArea: (blob: Blob, chosen: ChosenOptions, box: DrawnBox): Promise<Region | null> => job(chosen, async (deps, options) => {
      if (!(await models.ensure())) return null;
      deps.onStage?.('ocr');
      const found = await recognizeRegions(blob, options.from, { signal: deps.signal, crop: box, onProgress: deps.onProgress });
      deps.signal.throwIfAborted();
      if (found.length === 0) throw new NoTextError();
      const block: Region = { ...box, src: found.map((region) => region.src).join(' '), dst: '' };
      return (await translateFound([block], options, deps))[0] ?? null;
    }),
  };
}

export type GraphicRunner = ReturnType<typeof useGraphicRunner>;

/** The one-line status shown while a job runs. */
export function useProgressLabel(progress: RunProgress | null): string {
  const t = useWorkspaceText();
  if (!progress) return '';
  if (progress.stage === 'translate') return t('imageStageTranslate', [progress.done, progress.total]);
  return progress.total > 0 ? t('imageStageOcrCount', [progress.done, progress.total]) : t('imageStageOcr');
}
