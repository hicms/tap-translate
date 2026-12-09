// Finds the text of an image: decode, read with the OCR worker, join the lines into blocks, and map the boxes back to the image's own size.

import type { Region } from '../graphics';
import { createCacheModelStorage } from '../ocr/cache-storage';
import { OcrClient } from '../ocr/client';
import { createOcrWorker } from '../ocr/worker-factory';
import { UnsupportedLanguageError } from './errors';
import type { RgbImage } from '../ocr/image';
import { groupLines, type TextBlock } from './group';
import { rgbFromBlob, type Crop } from './file';

export const OCR_MAX_SIDE = 4096;
const MIN_CONFIDENCE = 30;

// PP-OCRv6's dictionary covers Chinese, Japanese and Latin-script text; it has no Cyrillic, Hangul, Arabic or Indic scripts.
const SUPPORTED = new Set(['auto', 'zh', 'zh-Hant', 'yue', 'en', 'ja', 'fr', 'pt', 'es', 'tr', 'it', 'de', 'ms', 'id', 'tl', 'pl', 'cs', 'nl']);

export const ocrSupports = (language: string): boolean => SUPPORTED.has(language);

let shared: OcrClient | null = null;

/** One worker per page, started the first time an image is read. */
export function ocrClient(): OcrClient {
  shared ??= new OcrClient(createCacheModelStorage(), createOcrWorker);
  return shared;
}

/** Frees the worker and the models it holds, e.g. before they are deleted. */
export function disposeOcrClient(): void {
  shared?.dispose();
  shared = null;
}

export interface RecognizeOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Reads only this part of the image; the regions come back in the image's coordinates. */
  crop?: Crop;
  client?: Pick<OcrClient, 'recognize'>;
}

/** The text blocks of a decoded image, in its own pixels. */
export async function recognizeBlocks(
  rgb: RgbImage, from: string, options: Pick<RecognizeOptions, 'signal' | 'onProgress' | 'client'> = {},
): Promise<TextBlock[]> {
  if (!ocrSupports(from)) throw new UnsupportedLanguageError(from);
  const result = await (options.client ?? ocrClient()).recognize(rgb, { signal: options.signal, onProgress: options.onProgress });
  return groupLines(result.lines, { minConfidence: MIN_CONFIDENCE });
}

/** The text blocks of an image as regions with an empty translation. */
export async function recognizeRegions(blob: Blob, from: string, options: RecognizeOptions = {}): Promise<Region[]> {
  // Refused before the image is decoded.
  if (!ocrSupports(from)) throw new UnsupportedLanguageError(from);
  const { rgb, scale, width, height } = await rgbFromBlob(blob, OCR_MAX_SIDE, options.crop);
  const blocks = await recognizeBlocks(rgb, from, options);
  const offsetX = options.crop?.x ?? 0;
  const offsetY = options.crop?.y ?? 0;
  return blocks.map((block) => {
    const x = Math.max(0, Math.round(block.x / scale + offsetX));
    const y = Math.max(0, Math.round(block.y / scale + offsetY));
    return {
      x, y,
      w: Math.max(1, Math.min(width - x, Math.round(block.w / scale))),
      h: Math.max(1, Math.min(height - y, Math.round(block.h / scale))),
      src: block.text, dst: '',
    };
  });
}
