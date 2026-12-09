import { describe, expect, it } from 'vitest';
import dictionary from '../lib/workspace/ocr/dict.txt?raw';
import { boxesFromMap, detectInput, detectSize } from '../lib/workspace/ocr/detect';
import {
  charsFromDictionary, OcrError, recognizeImage, type ModelRunner,
} from '../lib/workspace/ocr/engine';
import { convexHull, minAreaRect, quadBounds, type Pt } from '../lib/workspace/ocr/geometry';
import { createRgb, MAX_PIXELS, resizeRgb, rgbFromRgba, rotate270, type RgbImage } from '../lib/workspace/ocr/image';
import { centerOnInk, ctcDecode, flatCrop, recognizeInput, upright } from '../lib/workspace/ocr/recognize';

const pt = (x: number, y: number): Pt => ({ x, y });

function filled(width: number, height: number, value: number): RgbImage {
  const image = createRgb(width, height);
  image.data.fill(value);
  return image;
}

describe('dictionary', () => {
  it('has the 18708 entries the recogniser model has classes for, besides the CTC blank and the space', () => {
    const chars = charsFromDictionary(dictionary);
    expect(chars).toHaveLength(18710);
    expect(chars[0]).toBe('');
    expect(chars.at(-1)).toBe(' ');
    expect(chars).toContain('\u3000');
  });
});

describe('geometry', () => {
  it('finds a rotated rectangle', () => {
    const [cx, cy, hw, hh, angle] = [50, 40, 30, 5, 0.3];
    const [s, c] = [Math.sin(angle), Math.cos(angle)];
    const points = ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh], [0, hh], [hw, 0]] as const)
      .map(([a, b]) => pt(cx + a * c - b * s, cy + a * s + b * c));
    const rect = minAreaRect(points)!;
    expect(rect.center.x).toBeCloseTo(cx, 2);
    expect(rect.center.y).toBeCloseTo(cy, 2);
    expect(Math.max(rect.h1, rect.h2)).toBeCloseTo(hw, 2);
    expect(Math.min(rect.h1, rect.h2)).toBeCloseTo(hh, 2);
  });

  it('handles no points and a single line', () => {
    expect(minAreaRect([])).toBeNull();
    const rect = minAreaRect([pt(1, 1), pt(9, 1)])!;
    expect(Math.max(rect.h1, rect.h2)).toBeCloseTo(4, 5);
    expect(Math.min(rect.h1, rect.h2)).toBeCloseTo(0, 5);
  });

  it('keeps only the corners of a hull', () => {
    expect(convexHull([pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4), pt(2, 2), pt(2, 0)])).toHaveLength(4);
  });
});

describe('image operations', () => {
  it('composites transparent pixels onto white', () => {
    const image = rgbFromRgba([0, 0, 0, 0, 10, 20, 30, 255, 0, 0, 0, 128], 3, 1);
    expect([...image.data]).toEqual([255, 255, 255, 10, 20, 30, 127, 127, 127]);
  });

  it('keeps a flat color when resizing and averages when shrinking', () => {
    expect([...resizeRgb(filled(8, 8, 200), 3, 5).data].every((v) => v === 200)).toBe(true);
    const checker = createRgb(2, 2);
    checker.data.set([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0]);
    const one = resizeRgb(checker, 1, 1);
    expect(one.data[0]).toBeGreaterThanOrEqual(127);
    expect(one.data[0]).toBeLessThanOrEqual(128);
  });

  it('returns the same image when the size does not change', () => {
    const image = filled(4, 4, 1);
    expect(resizeRgb(image, 4, 4)).toBe(image);
  });

  it('turns a quarter turn counter-clockwise', () => {
    const image = createRgb(2, 1);
    image.data.set([1, 1, 1, 2, 2, 2]);
    const turned = rotate270(image);
    expect([turned.width, turned.height]).toEqual([1, 2]);
    expect([...turned.data]).toEqual([2, 2, 2, 1, 1, 1]);
  });
});

describe('detection', () => {
  it('sizes the input: caps the long side, raises the short side, rounds to 32', () => {
    expect(detectSize(1000, 800)).toEqual({ width: 992, height: 800 });
    expect(detectSize(5000, 1000)).toEqual({ width: 2560, height: 512 });
    expect(detectSize(200, 40)).toEqual({ width: 320, height: 64 });
  });

  it('writes planes in BGR order with the detector statistics', () => {
    const image = createRgb(64, 64);
    for (let i = 0; i < image.data.length; i += 3) image.data.set([255, 0, 0], i);
    const { data, dims } = detectInput(image);
    expect(dims).toEqual([1, 3, 64, 64]);
    const plane = 64 * 64;
    // Red lands in the last plane (BGR), blue in the first.
    expect(data[0]).toBeCloseTo((0 - 0.485) / 0.229, 4);
    expect(data[2 * plane]).toBeCloseTo((1 - 0.406) / 0.225, 4);
  });

  it('finds one box per blob, top to bottom, grown beyond the blob', () => {
    const [w, h] = [96, 64];
    const prob = new Float32Array(w * h);
    for (let y = 10; y < 22; y += 1) for (let x = 8; x < 80; x += 1) prob[y * w + x] = 0.9;
    for (let y = 40; y < 52; y += 1) for (let x = 8; x < 50; x += 1) prob[y * w + x] = 0.9;
    const quads = boxesFromMap(prob, w, h, 1, 1);
    expect(quads).toHaveLength(2);
    const first = quadBounds(quads[0]!);
    expect(first.x0).toBeLessThan(8);
    expect(first.x1).toBeGreaterThan(80);
    expect(first.y0).toBeLessThan(10);
    expect(first.y1).toBeGreaterThan(22);
    expect(quadBounds(quads[1]!).y0).toBeGreaterThan(first.y0);
  });

  it('scales boxes into image space', () => {
    const [w, h] = [96, 64];
    const prob = new Float32Array(w * h);
    for (let y = 10; y < 22; y += 1) for (let x = 8; x < 80; x += 1) prob[y * w + x] = 0.9;
    const plain = quadBounds(boxesFromMap(prob, w, h, 1, 1)[0]!);
    const doubled = quadBounds(boxesFromMap(prob, w, h, 2, 2)[0]!);
    expect(doubled.x1).toBeCloseTo(plain.x1 * 2, 3);
    expect(doubled.y0).toBeCloseTo(plain.y0 * 2, 3);
  });

  it('ignores faint blobs and specks', () => {
    const [w, h] = [64, 64];
    const faint = new Float32Array(w * h);
    for (let y = 10; y < 30; y += 1) for (let x = 10; x < 50; x += 1) faint[y * w + x] = 0.3;
    expect(boxesFromMap(faint, w, h, 1, 1)).toEqual([]);
    const speck = new Float32Array(w * h);
    speck[5 * w + 5] = 0.9;
    expect(boxesFromMap(speck, w, h, 1, 1)).toEqual([]);
  });
});

describe('recognition', () => {
  it('cuts an axis-aligned box out unchanged', () => {
    const image = createRgb(20, 10);
    for (let i = 0; i < image.data.length; i += 1) image.data[i] = i % 251;
    const crop = flatCrop(image, { center: pt(10, 5), u: pt(20, 0), v: pt(0, 10) });
    expect(crop.image.width).toBe(20);
    expect(crop.image.height).toBe(10);
    expect([...crop.image.data]).toEqual([...image.data]);
    expect(crop.heightIsV).toBe(true);
    expect(crop.heightDir).toEqual({ x: 0, y: 1 });
  });

  it('puts the long side of a vertical box along x, and turns tall crops upright', () => {
    const image = filled(40, 40, 128);
    const crop = flatCrop(image, { center: pt(20, 20), u: pt(4, 0), v: pt(0, 30) });
    expect(crop.image.width).toBe(4);
    expect(crop.image.height).toBe(30);
    const turned = upright(crop.image);
    expect([turned.width, turned.height]).toEqual([30, 4]);
    const wide = filled(30, 10, 1);
    expect(upright(wide)).toBe(wide);
  });

  it('pads the recogniser input to the minimum width with zeros and normalises to [-1, 1]', () => {
    const { data, dims } = recognizeInput(filled(48, 48, 255));
    expect(dims).toEqual([1, 3, 48, 320]);
    expect(data[0]).toBeCloseTo(1, 5);
    expect(data[100]).toBe(0);
    const long = recognizeInput(filled(4800, 48, 0));
    expect(long.dims[3]).toBe(3200);
  });

  it('collapses repeats and drops blanks when decoding', () => {
    const chars = ['', 'a', 'b', ' '];
    const step = (i: number) => Array.from({ length: 4 }, (_, k) => (k === i ? 1 : 0));
    const out = Float32Array.from([1, 1, 0, 1, 2, 2].flatMap(step));
    const decoded = ctcDecode(out, 4, chars);
    expect(decoded.text).toBe('aab');
    expect(decoded.confidence).toBeCloseTo(1, 6);
  });

  it('applies softmax to logits before using them as confidence', () => {
    const decoded = ctcDecode(Float32Array.from([0, 5, 0, 0]), 4, ['', 'a', 'b', ' ']);
    expect(decoded.text).toBe('a');
    expect(decoded.confidence).toBeGreaterThan(0.9);
    expect(decoded.confidence).toBeLessThan(1);
  });

  it('moves a box down onto its ink and keeps one without ink', () => {
    // 60x20 white crop with dark ink in rows 12..17: the box sits too high.
    const flat = filled(60, 20, 255);
    for (let y = 12; y < 18; y += 1) for (let x = 5; x < 55; x += 1) flat.data.fill(0, (y * 60 + x) * 3, (y * 60 + x) * 3 + 3);
    const quad = { center: pt(100, 50), u: pt(60, 0), v: pt(0, 20) };
    const moved = centerOnInk(quad, { image: flat, heightIsV: true, heightDir: pt(0, 1) });
    expect(moved.center.y).toBeGreaterThan(50);
    const blank = centerOnInk(quad, { image: filled(60, 20, 255), heightIsV: true, heightDir: pt(0, 1) });
    expect(blank).toBe(quad);
  });
});

describe('recognizeImage', () => {
  // A 192x64 image with a dark band; the stand-in detector marks it, the stand-in recogniser reads "ab".
  const image = filled(192, 64, 255);
  for (let y = 20; y < 44; y += 1) for (let x = 20; x < 170; x += 1) image.data.fill(0, (y * 192 + x) * 3, (y * 192 + x) * 3 + 3);
  const chars = charsFromDictionary('a\nb');

  const detect: ModelRunner = async ({ dims }) => {
    const [, , h, w] = dims as number[];
    const data = new Float32Array(h! * w!);
    for (let y = 16; y < 48; y += 1) for (let x = 16; x < 176; x += 1) data[y * w! + x] = 0.95;
    return { data, dims: [1, 1, h!, w!] };
  };
  const recognize: ModelRunner = async () => {
    const steps = [1, 1, 0, 2, 3];
    const data = new Float32Array(steps.length * chars.length);
    steps.forEach((cls, i) => { data[i * chars.length + cls] = 1; });
    return { data, dims: [1, steps.length, chars.length] };
  };

  it('returns the recognised line with a box around the band', async () => {
    const result = await recognizeImage(image, { detect, recognize, chars });
    expect(result.width).toBe(192);
    expect(result.lines).toHaveLength(1);
    const line = result.lines[0]!;
    expect(line.text).toBe('ab ');
    expect(line.confidence).toBeCloseTo(100, 3);
    expect(line.x).toBeLessThanOrEqual(20);
    expect(line.x + line.w).toBeGreaterThanOrEqual(170);
    expect(line.y).toBeLessThanOrEqual(20);
    expect(line.y + line.h).toBeGreaterThanOrEqual(44);
  });

  it('skips boxes that read as blank', async () => {
    const blank: ModelRunner = async () => ({ data: Float32Array.from([1, 0, 0, 0]), dims: [1, 1, 4] });
    expect((await recognizeImage(image, { detect, recognize: blank, chars })).lines).toEqual([]);
  });

  it('refuses a detector output of the wrong size and a recogniser with the wrong classes', async () => {
    const wrongSize: ModelRunner = async () => ({ data: new Float32Array(4), dims: [1, 1, 2, 2] });
    await expect(recognizeImage(image, { detect: wrongSize, recognize, chars })).rejects.toMatchObject({ code: 'badOutput' });
    const wrongClasses: ModelRunner = async () => ({ data: new Float32Array(5), dims: [1, 1, 5] });
    await expect(recognizeImage(image, { detect, recognize: wrongClasses, chars })).rejects.toBeInstanceOf(OcrError);
  });

  it('refuses images with too many pixels before reading them', async () => {
    const huge = { width: MAX_PIXELS, height: 2, data: new Uint8Array(0) };
    await expect(recognizeImage(huge, { detect, recognize, chars })).rejects.toMatchObject({ code: 'tooManyPixels' });
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(recognizeImage(image, { detect, recognize, chars }, { signal: controller.signal })).rejects.toBeDefined();
  });
});
