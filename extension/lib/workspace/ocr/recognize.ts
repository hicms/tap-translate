// Text recognition with PaddleOCR's CTC recogniser: cutting a detected box out of the image, the input tensor, and decoding.

import type { Pt, Quad } from './geometry';
import { createRgb, resizeRgb, rotate270, type RgbImage } from './image';

const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 320;
const REC_MAX_WIDTH = 3200;
/** Summed per-channel difference from the background above which a pixel counts as text. */
const INK_CONTRAST = 90;

function sample(image: RgbImage, x: number, y: number): [number, number, number] {
  const { width, height, data } = image;
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (xi: number, yi: number) => (Math.min(height - 1, Math.max(0, yi)) * width + Math.min(width - 1, Math.max(0, xi))) * 3;
  const i00 = at(x0, y0);
  const i10 = at(x0 + 1, y0);
  const i01 = at(x0, y0 + 1);
  const i11 = at(x0 + 1, y0 + 1);
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const top = data[i00 + c]! * (1 - tx) + data[i10 + c]! * tx;
    const bottom = data[i01 + c]! * (1 - tx) + data[i11 + c]! * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
  return out;
}

export interface FlatCrop {
  image: RgbImage;
  /** Which of the quad's side vectors became the crop's height: the second one, v, when true. */
  heightIsV: boolean;
  /** The crop's height axis in image space, unit length. */
  heightDir: Pt;
}

const length = (p: Pt) => Math.hypot(p.x, p.y);

/**
 * Cuts the text box out of the image with its long side along the x axis: the side closer to horizontal becomes the
 * width, pointing right, and the other side the height, pointing down.
 */
export function flatCrop(image: RgbImage, quad: Quad): FlatCrop {
  const horizontal = (p: Pt) => Math.abs(p.x) / Math.max(length(p), Number.EPSILON);
  const heightIsV = horizontal(quad.u) >= horizontal(quad.v);
  let wv = heightIsV ? quad.u : quad.v;
  let hv = heightIsV ? quad.v : quad.u;
  if (wv.x < 0) wv = { x: -wv.x, y: -wv.y };
  if (hv.y < 0) hv = { x: -hv.x, y: -hv.y };
  const cw = Math.min(8192, Math.max(1, Math.round(length(wv))));
  const ch = Math.min(8192, Math.max(1, Math.round(length(hv))));
  const tl = { x: quad.center.x - wv.x / 2 - hv.x / 2, y: quad.center.y - wv.y / 2 - hv.y / 2 };
  const flat = createRgb(cw, ch);
  for (let r = 0; r < ch; r += 1) {
    for (let c = 0; c < cw; c += 1) {
      const fu = (c + 0.5) / cw;
      const fv = (r + 0.5) / ch;
      const v = sample(image, tl.x + fu * wv.x + fv * hv.x, tl.y + fu * wv.y + fv * hv.y);
      const o = (r * cw + c) * 3;
      flat.data[o] = Math.round(v[0]);
      flat.data[o + 1] = Math.round(v[1]);
      flat.data[o + 2] = Math.round(v[2]);
    }
  }
  const n = Math.max(length(hv), Number.EPSILON);
  return { image: flat, heightIsV, heightDir: { x: hv.x / n, y: hv.y / n } };
}

/** Tall boxes (vertical text) are turned a quarter turn counter-clockwise, as PaddleOCR does. */
export function upright(flat: RgbImage): RgbImage {
  return flat.height / flat.width >= 1.5 ? rotate270(flat) : flat;
}

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * The detector boxes the whole line height, so the box sits a few pixels off the glyphs (usually low, because the
 * font's descender space is included). This moves the box so the ink is centred in it, and grows it when needed so the
 * ink, plus a margin, is always covered. Vertical text and boxes without clear ink are left as they are.
 */
export function centerOnInk(quad: Quad, flat: FlatCrop): Quad {
  const { width: w, height: h, data } = flat.image;
  if (h < 6 || w < 6 || h / w >= 1.5) return quad;
  // Background: per-channel median of the box border, which is mostly margin around the text.
  const border: number[][] = [[], [], []];
  const edge = Math.max(1, Math.min(2, Math.floor(h / 4)));
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (y < edge || y >= h - edge || x < edge || x >= w - edge) {
        for (let c = 0; c < 3; c += 1) border[c]!.push(data[(y * w + x) * 3 + c]!);
      }
    }
  }
  const bg = border.map(median);
  const minPixels = Math.max(2, Math.floor(w / 200));
  const isInkRow = (y: number) => {
    let n = 0;
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      if (Math.abs(data[i]! - bg[0]!) + Math.abs(data[i + 1]! - bg[1]!) + Math.abs(data[i + 2]! - bg[2]!) > INK_CONTRAST) n += 1;
    }
    return n >= minPixels;
  };
  let top = -1;
  for (let y = 0; y < h; y += 1) if (isInkRow(y)) { top = y; break; }
  let bottom = -1;
  for (let y = h - 1; y >= 0; y -= 1) if (isInkRow(y)) { bottom = y; break; }
  if (top < 0 || bottom < 0) return quad;
  const ink = bottom - top + 1;
  if (ink < h * 0.25) return quad;
  const margin = Math.max(ink * 0.05, 2);
  const newHeight = Math.max(h, ink + 2 * margin);
  const shift = top + ink / 2 - h / 2;
  const dir = flat.heightDir;
  const scale = newHeight / h;
  const scaled = (side: Pt): Pt => ({ x: side.x * scale, y: side.y * scale });
  return {
    center: { x: quad.center.x + dir.x * shift, y: quad.center.y + dir.y * shift },
    u: flat.heightIsV ? quad.u : scaled(quad.u),
    v: flat.heightIsV ? scaled(quad.v) : quad.v,
  };
}

/** The recogniser input: height 48, width in proportion, padded on the right to at least 320 (padding stays 0, mid-grey after normalisation). */
export function recognizeInput(crop: RgbImage): { data: Float32Array; dims: [number, number, number, number] } {
  const targetWidth = Math.min(REC_MAX_WIDTH, Math.max(1, Math.ceil((REC_HEIGHT * crop.width) / crop.height)));
  const resized = resizeRgb(crop, targetWidth, REC_HEIGHT);
  const canvasWidth = Math.max(targetWidth, REC_MIN_WIDTH);
  const plane = REC_HEIGHT * canvasWidth;
  const data = new Float32Array(3 * plane);
  for (let y = 0; y < REC_HEIGHT; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      const i = y * canvasWidth + x;
      for (let c = 0; c < 3; c += 1) data[c * plane + i] = (resized.data[(y * targetWidth + x) * 3 + (2 - c)]! / 255 - 0.5) / 0.5;
    }
  }
  return { data, dims: [1, 3, REC_HEIGHT, canvasWidth] };
}

/** Greedy CTC decoding. Index 0 is the blank. Returns the text and the mean probability of the kept characters (0..1). */
export function ctcDecode(out: Float32Array, classes: number, chars: readonly string[]): { text: string; confidence: number } {
  let text = '';
  let total = 0;
  let n = 0;
  let previous = 0;
  for (let offset = 0; offset + classes <= out.length; offset += classes) {
    let best = 0;
    let bestValue = -Infinity;
    let sum = 0;
    let min = Infinity;
    for (let i = 0; i < classes; i += 1) {
      const value = out[offset + i]!;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
      sum += value;
      min = Math.min(min, value);
    }
    // The exported graph ends in softmax; compute it here if a different export hands back logits.
    let p = bestValue;
    if (!(min >= 0 && Math.abs(sum - 1) < 0.05)) {
      let denominator = 0;
      for (let i = 0; i < classes; i += 1) denominator += Math.exp(out[offset + i]! - bestValue);
      p = 1 / denominator;
    }
    if (best !== 0 && best !== previous) {
      text += chars[best] ?? '';
      total += p;
      n += 1;
    }
    previous = best;
  }
  return { text, confidence: n > 0 ? total / n : 0 };
}
