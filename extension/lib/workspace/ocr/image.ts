// A plain RGB bitmap and the few operations the OCR pipeline needs, so it runs the same in a worker, a page and tests.

export interface RgbImage {
  width: number;
  height: number;
  /** Interleaved R, G, B; width * height * 3 bytes. */
  data: Uint8Array;
}

/** Decoded images above this many pixels are refused rather than risking running out of memory. */
export const MAX_PIXELS = 60_000_000;

export function createRgb(width: number, height: number): RgbImage {
  return { width, height, data: new Uint8Array(width * height * 3) };
}

/** Drops the alpha channel by compositing onto white; transparent pixels would turn black otherwise, and text on a transparent background is common. */
export function rgbFromRgba(rgba: ArrayLike<number>, width: number, height: number): RgbImage {
  const out = createRgb(width, height);
  for (let i = 0, j = 0; i < width * height * 4; i += 4, j += 3) {
    const a = rgba[i + 3]!;
    for (let c = 0; c < 3; c += 1) out.data[j + c] = Math.floor((rgba[i + c]! * a + 255 * (255 - a) + 127) / 255);
  }
  return out;
}

const triangle = (x: number) => (Math.abs(x) < 1 ? 1 - Math.abs(x) : 0);

/** Resamples along one axis with a triangle filter whose width grows when shrinking (area-like averaging). */
function resampleAxis(src: Float32Array, width: number, height: number, horizontal: boolean, outLength: number): Float32Array {
  const inLength = horizontal ? width : height;
  const ratio = inLength / outLength;
  const scale = Math.max(ratio, 1);
  const support = scale;
  const outWidth = horizontal ? outLength : width;
  const outHeight = horizontal ? height : outLength;
  const out = new Float32Array(outWidth * outHeight * 3);
  const weights: { start: number; values: Float32Array }[] = [];
  for (let o = 0; o < outLength; o += 1) {
    const center = (o + 0.5) * ratio;
    const start = Math.max(0, Math.floor(center - support));
    const end = Math.min(inLength, Math.ceil(center + support));
    const values = new Float32Array(Math.max(0, end - start));
    let sum = 0;
    for (let i = start; i < end; i += 1) {
      const weight = triangle((i - center + 0.5) / scale);
      values[i - start] = weight;
      sum += weight;
    }
    if (sum > 0) for (let k = 0; k < values.length; k += 1) values[k] = values[k]! / sum;
    weights.push({ start, values });
  }
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const { start, values } = weights[horizontal ? x : y]!;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < values.length; k += 1) {
        const sx = horizontal ? start + k : x;
        const sy = horizontal ? y : start + k;
        const i = (sy * width + sx) * 3;
        const weight = values[k]!;
        r += src[i]! * weight;
        g += src[i + 1]! * weight;
        b += src[i + 2]! * weight;
      }
      const o = (y * outWidth + x) * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
    }
  }
  return out;
}

/** Bilinear resize; shrinking averages over the covered area. */
export function resizeRgb(image: RgbImage, width: number, height: number): RgbImage {
  if (width === image.width && height === image.height) return image;
  let current: Float32Array = Float32Array.from(image.data);
  let currentWidth = image.width;
  let currentHeight = image.height;
  // The cheaper axis first keeps the intermediate buffer small.
  const horizontalFirst = image.height * width <= height * image.width;
  const steps = horizontalFirst ? [true, false] : [false, true];
  for (const horizontal of steps) {
    const target = horizontal ? width : height;
    current = resampleAxis(current, currentWidth, currentHeight, horizontal, target);
    if (horizontal) currentWidth = target;
    else currentHeight = target;
  }
  const out = createRgb(width, height);
  for (let i = 0; i < out.data.length; i += 1) out.data[i] = Math.min(255, Math.max(0, Math.round(current[i]!)));
  return out;
}

/** A quarter turn counter-clockwise. */
export function rotate270(image: RgbImage): RgbImage {
  const { width, height, data } = image;
  const out = createRgb(height, width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 3;
      const to = ((width - 1 - x) * height + y) * 3;
      out.data[to] = data[from]!;
      out.data[to + 1] = data[from + 1]!;
      out.data[to + 2] = data[from + 2]!;
    }
  }
  return out;
}
