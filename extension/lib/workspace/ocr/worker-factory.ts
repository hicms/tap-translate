import type { WorkerLike } from './client';
// Vite builds the worker and its WebAssembly into the extension and hands back the URL of the built script.
import workerUrl from './worker.ts?worker&url';

export const createOcrWorker = (): WorkerLike => new Worker(workerUrl, { type: 'module' });
