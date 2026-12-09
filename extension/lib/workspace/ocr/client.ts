// The page's handle on the OCR worker: starts it with the stored models on first use and runs one image at a time.

import dictionary from './dict.txt?raw';
import type { OcrResult } from './engine';
import type { RgbImage } from './image';
import { loadModels, ModelError, type ModelStorage, type OcrModelSpec } from './models';
import type { OcrRequest, OcrResponse, OcrWorkerErrorCode } from './worker-protocol';

export type OcrClientErrorCode = OcrWorkerErrorCode | 'missing' | 'aborted' | 'init';

export class OcrClientError extends Error {
  constructor(readonly code: OcrClientErrorCode, detail = '') {
    super(detail ? `ocr: ${code}: ${detail}` : `ocr: ${code}`);
    this.name = 'OcrClientError';
  }
}

export interface WorkerLike {
  postMessage(message: OcrRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<OcrResponse>) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent<OcrResponse>) => void): void;
  removeEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
}

export interface RecognizeRunOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const defaultWorker = (): WorkerLike => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

export class OcrClient {
  private worker: WorkerLike | null = null;
  private starting: Promise<WorkerLike> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 1;

  constructor(
    private readonly storage: ModelStorage,
    private readonly createWorker: () => WorkerLike = defaultWorker,
    private readonly specs?: readonly OcrModelSpec[],
  ) {}

  /** Runs after every earlier image, because the single-threaded worker reads one image at a time. */
  recognize(image: RgbImage, options: RecognizeRunOptions = {}): Promise<OcrResult> {
    const run = this.queue.then(() => this.recognizeNow(image, options));
    this.queue = run.catch(() => undefined);
    return run;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.starting = null;
  }

  private start(): Promise<WorkerLike> {
    this.starting ??= (async () => {
      let models;
      try {
        models = await loadModels(this.storage, this.specs);
      } catch (error) {
        throw error instanceof ModelError ? new OcrClientError('missing') : error;
      }
      const worker = this.createWorker();
      await new Promise<void>((resolve, reject) => {
        const onMessage = (event: MessageEvent<OcrResponse>) => {
          if (event.data.type === 'ready') resolve();
          else if (event.data.type === 'initError') reject(new OcrClientError('init', event.data.message));
          else return;
          worker.removeEventListener('message', onMessage);
        };
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', (event) => reject(new OcrClientError('init', event.message)));
        worker.postMessage(
          { type: 'init', det: models.det, rec: models.rec, dictionary },
          [models.det.buffer as ArrayBuffer, models.rec.buffer as ArrayBuffer],
        );
      }).catch((error: unknown) => {
        worker.terminate();
        throw error;
      });
      this.worker = worker;
      return worker;
    })();
    this.starting.catch(() => { this.starting = null; });
    return this.starting;
  }

  private async recognizeNow(image: RgbImage, options: RecognizeRunOptions): Promise<OcrResult> {
    const { signal, onProgress } = options;
    if (signal?.aborted) throw new OcrClientError('aborted');
    const worker = await this.start();
    if (signal?.aborted) throw new OcrClientError('aborted');
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<OcrResult>((resolve, reject) => {
      const onAbort = () => {
        // The worker is busy inside a model call and cannot be interrupted, so it is replaced.
        finish();
        this.dispose();
        reject(new OcrClientError('aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const finish = () => {
        signal?.removeEventListener('abort', onAbort);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };
      const onMessage = (event: MessageEvent<OcrResponse>) => {
        const message = event.data;
        if (!('id' in message) || message.id !== id) return;
        if (message.type === 'progress') return onProgress?.(message.done, message.total);
        finish();
        if (message.type === 'result') resolve(message.result);
        else if (message.type === 'error') reject(new OcrClientError(message.code, message.message));
      };
      const onError = (event: ErrorEvent) => {
        finish();
        this.dispose();
        reject(new OcrClientError('failed', event.message));
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      // The pixels are copied, not moved, so the caller can still draw from its own image.
      worker.postMessage({ type: 'run', id, width: image.width, height: image.height, data: image.data });
    });
  }
}
