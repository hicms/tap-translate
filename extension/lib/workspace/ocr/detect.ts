// Text detection with PaddleOCR's DB detector: the size the image is fed at, the input tensor, and the boxes found in the probability map.

import { minAreaRect, quadBounds, type Pt, type Quad } from './geometry';
import { resizeRgb, type RgbImage } from './image';

/** Longest side fed to the detector; larger images are scaled down, which keeps latency bounded. */
const DET_MAX_SIDE = 2560;
/** Images with a shorter side below this are scaled up so small snippets still produce a text map. */
const DET_MIN_SIDE = 64;
const DET_THRESH = 0.2;
const DET_BOX_THRESH = 0.45;
const DET_UNCLIP_RATIO = 1.4;
const DET_MAX_CANDIDATES = 3000;
const DET_MIN_SIZE = 3;
const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;

const round32 = (value: number) => Math.max(1, Math.round(value / 32)) * 32;

/** The size the detector is fed at: the longest side capped, the shortest side raised, both rounded to a multiple of 32. */
export function detectSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  let ratio = 1;
  if (long > DET_MAX_SIDE) ratio = DET_MAX_SIDE / long;
  else if (short < DET_MIN_SIDE) ratio = DET_MIN_SIDE / short;
  return { width: round32(width * ratio), height: round32(height * ratio) };
}

/** Planes in BGR order, each channel normalised with the statistic at the same index, as the model was trained. */
export function detectInput(image: RgbImage): { data: Float32Array; dims: [number, number, number, number] } {
  const size = detectSize(image.width, image.height);
  const resized = resizeRgb(image, size.width, size.height);
  const plane = size.width * size.height;
  const data = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    for (let c = 0; c < 3; c += 1) data[c * plane + i] = (resized.data[i * 3 + (2 - c)]! / 255 - DET_MEAN[c]!) / DET_STD[c]!;
  }
  return { data, dims: [1, 3, size.height, size.width] };
}

function componentQuad(
  points: Pt[], prob: Float32Array, width: number, height: number, fallbackScore: number, sx: number, sy: number,
): Quad | null {
  const rect = minAreaRect(points);
  if (!rect) return null;
  const { center: c, e1, e2, h1, h2 } = rect;
  if (Math.min(2 * h1, 2 * h2) < DET_MIN_SIZE) return null;
  // Score: mean probability over the rectangle, not just over the thresholded pixels, so faint blobs are rejected.
  const reach = h1 + h2 + 1;
  const x0 = Math.max(0, Math.floor(c.x - reach));
  const x1 = Math.min(width, Math.ceil(c.x + reach));
  const y0 = Math.max(0, Math.floor(c.y - reach));
  const y1 = Math.min(height, Math.ceil(c.y + reach));
  let total = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const dx = x + 0.5 - c.x;
      const dy = y + 0.5 - c.y;
      if (Math.abs(dx * e1.x + dy * e1.y) <= h1 && Math.abs(dx * e2.x + dy * e2.y) <= h2) {
        total += prob[y * width + x]!;
        n += 1;
      }
    }
  }
  if ((n > 0 ? total / n : fallbackScore) < DET_BOX_THRESH) return null;
  // The distance PaddleOCR gives pyclipper: area * ratio / perimeter. Growing every side of a rectangle by it is
  // that offset, apart from the rounded corners.
  const a0 = 2 * h1;
  const b0 = 2 * h2;
  const d = (a0 * b0 * DET_UNCLIP_RATIO) / (2 * (a0 + b0));
  const a = a0 + 2 * d;
  const b = b0 + 2 * d;
  if (Math.min(a, b) < DET_MIN_SIZE + 2) return null;
  return {
    center: { x: c.x * sx, y: c.y * sy },
    u: { x: e1.x * a * sx, y: e1.y * a * sy },
    v: { x: e2.x * b * sx, y: e2.y * b * sy },
  };
}

/** Text boxes in image space (scaled by sx, sy), top to bottom. */
export function boxesFromMap(prob: Float32Array, width: number, height: number, sx: number, sy: number): Quad[] {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) mask[i] = prob[i]! > DET_THRESH ? 1 : 0;
  const quads: Quad[] = [];
  const stack: number[] = [];
  for (let startY = 0; startY < height; startY += 1) {
    for (let startX = 0; startX < width; startX += 1) {
      if (!mask[startY * width + startX]) continue;
      // 8-connected flood fill, recording the horizontal extremes of every row.
      const lows: number[] = [];
      const highs: number[] = [];
      let count = 0;
      let sum = 0;
      mask[startY * width + startX] = 0;
      stack.push(startY * width + startX);
      while (stack.length > 0) {
        const index = stack.pop()!;
        const y = Math.floor(index / width);
        const x = index - y * width;
        count += 1;
        sum += prob[index]!;
        const row = y - startY;
        while (lows.length <= row) {
          lows.push(Infinity);
          highs.push(-Infinity);
        }
        lows[row] = Math.min(lows[row]!, x);
        highs[row] = Math.max(highs[row]!, x);
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const next = ny * width + nx;
            if (mask[next]) {
              mask[next] = 0;
              stack.push(next);
            }
          }
        }
      }
      if (count < 4 || quads.length >= DET_MAX_CANDIDATES) continue;
      const points: Pt[] = [];
      lows.forEach((low, i) => {
        if (low === Infinity) return;
        const y = startY + i + 0.5;
        points.push({ x: low + 0.5, y }, { x: highs[i]! + 0.5, y });
      });
      const quad = componentQuad(points, prob, width, height, sum / count, sx, sy);
      if (quad) quads.push(quad);
    }
  }
  return quads
    .map((quad) => ({ quad, bounds: quadBounds(quad) }))
    .sort((a, b) => a.bounds.y0 - b.bounds.y0 || a.bounds.x0 - b.bounds.x0)
    .map((entry) => entry.quad);
}
