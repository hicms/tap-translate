// The OCR pipeline: detect text boxes, read each one, and return the lines in reading order. The neural networks are
// injected, so the same code runs on ONNX Runtime in a worker and on stand-ins in tests.

import { boxesFromMap, detectInput, detectSize } from './detect';
import { quadBounds } from './geometry';
import { MAX_PIXELS, type RgbImage } from './image';
import { centerOnInk, ctcDecode, flatCrop, recognizeInput, upright } from './recognize';

export interface Tensor {
  data: Float32Array;
  dims: readonly number[];
}

/** One loaded model: takes a float tensor and returns the first output. */
export type ModelRunner = (input: Tensor) => Promise<Tensor>;

export interface OcrLine {
  text: string;
  /** 0..100 */
  confidence: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrResult {
  width: number;
  height: number;
  lines: OcrLine[];
}

export type OcrErrorCode = 'tooManyPixels' | 'badOutput';

export class OcrError extends Error {
  constructor(readonly code: OcrErrorCode) {
    super(`ocr: ${code}`);
    this.name = 'OcrError';
  }
}

/** Index 0 is the CTC blank, then the dictionary, then the space character. */
export function charsFromDictionary(dictionary: string): string[] {
  return ['', ...dictionary.split('\n').map((line) => line.replace(/\r$/, '')).filter((line) => line !== ''), ' '];
}

export interface OcrModels {
  detect: ModelRunner;
  recognize: ModelRunner;
  chars: readonly string[];
}

export interface RecognizeOptions {
  signal?: AbortSignal;
  /** Called after each text box is read. */
  onProgress?: (done: number, total: number) => void;
}

export async function recognizeImage(image: RgbImage, models: OcrModels, options: RecognizeOptions = {}): Promise<OcrResult> {
  const { signal, onProgress } = options;
  const { width, height } = image;
  if (width * height > MAX_PIXELS) throw new OcrError('tooManyPixels');
  const input = detectInput(image);
  const size = detectSize(width, height);
  const map = await models.detect({ data: input.data, dims: input.dims });
  const mapHeight = map.dims[map.dims.length - 2];
  const mapWidth = map.dims[map.dims.length - 1];
  if (mapWidth !== size.width || mapHeight !== size.height) throw new OcrError('badOutput');
  const quads = boxesFromMap(map.data, size.width, size.height, width / size.width, height / size.height);

  const lines: OcrLine[] = [];
  let done = 0;
  for (const quad of quads) {
    signal?.throwIfAborted();
    const flat = flatCrop(image, quad);
    const rec = recognizeInput(upright(flat.image));
    const output = await models.recognize({ data: rec.data, dims: rec.dims });
    const classes = output.dims[output.dims.length - 1] ?? 0;
    if (classes !== models.chars.length) throw new OcrError('badOutput');
    const { text, confidence } = ctcDecode(output.data, classes, models.chars);
    done += 1;
    onProgress?.(done, quads.length);
    if (!text.trim()) continue;
    const bounds = quadBounds(centerOnInk(quad, flat));
    const x = Math.min(width - 1, Math.max(0, Math.floor(bounds.x0)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(bounds.y0)));
    lines.push({
      text, confidence: confidence * 100, x, y,
      w: Math.max(1, Math.min(width, Math.ceil(bounds.x1)) - x),
      h: Math.max(1, Math.min(height, Math.ceil(bounds.y1)) - y),
    });
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  return { width, height, lines };
}
