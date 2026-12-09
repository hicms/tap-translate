// Paints translations over the original image: each region's text is covered with the colour around it
// and the translation is drawn in the box, in the largest font that fits.

import type { Region } from '../graphics';
import { canvasToBlob, loadImage } from './file';
import { estimateSourceFontSize, fitText, isRtlText } from './text-fit';

export type ViewMode = 'original' | 'translated' | 'compare';

export const FONT_FAMILY = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Hiragino Sans GB","Noto Sans",system-ui,sans-serif';

export type Rgb = [number, number, number];

/** Reads the RGBA pixels of a rectangle that lies inside the image. */
export type ReadPixels = (x: number, y: number, w: number, h: number) => ArrayLike<number>;

const RING = 2;

/** The most frequent colour (5-bit buckets) of a ring of pixels just outside the box; robust against outlines and gradients. */
export function dominantColor(read: ReadPixels, width: number, height: number, x: number, y: number, w: number, h: number): Rgb {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  const strips: Array<[number, number, number, number]> = [
    [x0, y0 - RING, x1 - x0, RING],
    [x0, y1, x1 - x0, RING],
    [x0 - RING, y0, RING, y1 - y0],
    [x1, y0, RING, y1 - y0],
  ];
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  for (const [sx, sy, sw, sh] of strips) {
    const cx = Math.max(0, sx);
    const cy = Math.max(0, sy);
    const cw = Math.min(width, sx + sw) - cx;
    const ch = Math.min(height, sy + sh) - cy;
    if (cw <= 0 || ch <= 0) continue;
    const data = read(cx, cy, cw, ch);
    const step = Math.max(1, Math.floor((cw * ch) / 400));
    for (let i = 0; i < cw * ch; i += step) {
      const o = i * 4;
      if (data[o + 3]! < 8) continue;
      const key = ((data[o]! >> 3) << 10) | ((data[o + 1]! >> 3) << 5) | (data[o + 2]! >> 3);
      const entry = buckets.get(key);
      if (entry) {
        entry.n += 1;
        entry.r += data[o]!;
        entry.g += data[o + 1]!;
        entry.b += data[o + 2]!;
      } else {
        buckets.set(key, { n: 1, r: data[o]!, g: data[o + 1]!, b: data[o + 2]! });
      }
      total += 1;
    }
  }
  if (!total) {
    const data = read(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    return [data[0] ?? 255, data[1] ?? 255, data[2] ?? 255];
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const entry of buckets.values()) if (!best || entry.n > best.n) best = entry;
  return [Math.round(best!.r / best!.n), Math.round(best!.g / best!.n), Math.round(best!.b / best!.n)];
}

export const luminance = ([r, g, b]: Rgb): number => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

function paintRegion(context: CanvasRenderingContext2D, width: number, height: number, region: Region, background: Rgb): void {
  const pad = Math.min(6, Math.max(2, region.h * 0.1));
  const boxX = region.x - pad;
  const boxW = region.w + 2 * pad;
  const innerW = Math.max(4, region.w);
  const innerH = Math.max(4, region.h);
  const measure = (text: string, size: number) => {
    context.font = `500 ${size}px ${FONT_FAMILY}`;
    return context.measureText(text).width;
  };
  const estimate = estimateSourceFontSize(region.src, innerW, innerH);
  const fit = fitText({
    text: region.dst, boxW: innerW, boxH: innerH, measure, minFont: 8,
    maxFont: Math.min(innerH, Math.max(10, estimate * 1.3), 120),
  });
  const textH = fit.lines.length * fit.fontSize * fit.lineHeight;
  let fillY = region.y - pad;
  let fillH = region.h + 2 * pad;
  if (fit.overflow && textH > innerH) {
    const grow = textH - innerH;
    fillY = Math.max(0, fillY - grow / 2);
    fillH = Math.min(height - fillY, fillH + grow);
  }
  context.fillStyle = `rgb(${background[0]},${background[1]},${background[2]})`;
  context.fillRect(boxX, fillY, boxW, fillH);
  context.fillStyle = luminance(background) < 0.55 ? '#ffffff' : '#141414';
  context.font = `500 ${fit.fontSize}px ${FONT_FAMILY}`;
  context.textBaseline = 'middle';
  const rtl = isRtlText(region.dst);
  const centered = region.w < width * 0.45 || fit.lines.length === 1;
  context.direction = rtl ? 'rtl' : 'ltr';
  context.textAlign = centered ? 'center' : rtl ? 'right' : 'left';
  const lineH = fit.fontSize * fit.lineHeight;
  const top = fillY + (fillH - fit.lines.length * lineH) / 2;
  const textX = centered ? region.x + region.w / 2 : rtl ? region.x + region.w : region.x;
  fit.lines.forEach((line, index) => context.fillText(line, textX, top + lineH * (index + 0.5), Math.max(innerW, boxW)));
}

/** Draws the image and then every translated region over it. The canvas takes the given size. */
export function drawOverlay(canvas: HTMLCanvasElement, source: CanvasImageSource, width: number, height: number, regions: readonly Region[]): void {
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, width, height);
  const todo = regions.filter((region) => region.dst.trim() && region.w > 0 && region.h > 0);
  // Every background is read before anything is painted, so a neighbour's fill never leaks into it.
  const read: ReadPixels = (x, y, w, h) => context.getImageData(x, y, w, h).data;
  const backgrounds = todo.map((region) => {
    const pad = Math.min(6, Math.max(2, region.h * 0.1));
    return dominantColor(read, width, height, region.x - pad - 1, region.y - pad - 1, region.w + 2 * pad + 2, region.h + 2 * pad + 2);
  });
  todo.forEach((region, index) => paintRegion(context, width, height, region, backgrounds[index]!));
}

export function drawOriginal(canvas: HTMLCanvasElement, source: CanvasImageSource, width: number, height: number): void {
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(source, 0, 0, width, height);
}

/** The translated image as a PNG. */
export async function exportTranslatedBlob(blob: Blob, regions: readonly Region[]): Promise<Blob> {
  const image = await loadImage(blob);
  try {
    const canvas = document.createElement('canvas');
    drawOverlay(canvas, image.source, image.width, image.height, regions);
    return await canvasToBlob(canvas);
  } finally {
    image.close();
  }
}
