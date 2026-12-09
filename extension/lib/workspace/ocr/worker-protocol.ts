// Messages between the page and the OCR worker.

import type { OcrResult } from './engine';

export type OcrRequest =
  | { type: 'init'; det: Uint8Array; rec: Uint8Array; dictionary: string }
  | { type: 'run'; id: number; width: number; height: number; data: Uint8Array };

export type OcrWorkerErrorCode = 'tooManyPixels' | 'badOutput' | 'failed';

export type OcrResponse =
  | { type: 'ready' }
  | { type: 'initError'; message: string }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'result'; id: number; result: OcrResult }
  | { type: 'error'; id: number; code: OcrWorkerErrorCode; message: string };
