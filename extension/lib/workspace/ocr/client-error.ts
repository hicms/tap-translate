import type { OcrWorkerErrorCode } from './worker-protocol';

export type OcrClientErrorCode = OcrWorkerErrorCode | 'missing' | 'aborted' | 'init';

export class OcrClientError extends Error {
  constructor(readonly code: OcrClientErrorCode, detail = '') {
    super(detail ? `ocr: ${code}: ${detail}` : `ocr: ${code}`);
    this.name = 'OcrClientError';
  }
}
