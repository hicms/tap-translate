// Getting an image from a file into the forms the workspace needs: a decoded bitmap to draw, an RGB buffer for the OCR, a PNG to save.

import { MAX_IMAGE_BYTES } from '../graphics';
import { rgbFromRgba, type RgbImage } from '../ocr/image';

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const KEEP_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ALL_TYPES = [...KEEP_TYPES, 'image/gif'];

export type ImageFileErrorCode = 'type' | 'tooLarge' | 'decode' | 'encode';

export class ImageFileError extends Error {
  constructor(readonly code: ImageFileErrorCode) {
    super(`image: ${code}`);
    this.name = 'ImageFileError';
  }
}

export interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

async function loadViaElement(blob: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new ImageFileError('decode');
  }
  return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
}

/** Decodes the first frame of an image, honoring its EXIF orientation. */
export async function loadImage(blob: Blob): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some formats only the image element decodes; it reports a real failure itself.
    }
  }
  return loadViaElement(blob);
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new ImageFileError('encode'))), type);
  });
}

export const baseName = (name: string): string => name.replace(/\.[^.\\/]+$/, '');

export interface PreparedImage {
  blob: Blob;
  name: string;
  width: number;
  height: number;
}

/** Checks an uploaded file; a GIF or any other format is flattened to a PNG of its first frame. */
export async function prepareImageFile(file: File): Promise<PreparedImage> {
  const type = file.type || '';
  if (!ALL_TYPES.includes(type)) throw new ImageFileError('type');
  if (file.size > MAX_IMAGE_BYTES) throw new ImageFileError('tooLarge');
  const image = await loadImage(file);
  try {
    if (KEEP_TYPES.includes(type)) return { blob: file, name: file.name || 'image.png', width: image.width, height: image.height };
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.drawImage(image.source, 0, 0);
    return { blob: await canvasToBlob(canvas), name: `${baseName(file.name || 'image')}.png`, width: image.width, height: image.height };
  } finally {
    image.close();
  }
}

export const imageFilesFrom = (list: ArrayLike<File> | null | undefined): File[] => (
  Array.from(list ?? []).filter((file) => file.type.startsWith('image/'))
);

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The image, or the part of it inside `crop`, shrunk so its longer side is at most `maxSide`, as RGB for the OCR. */
export async function rgbFromBlob(blob: Blob, maxSide: number, crop?: Crop): Promise<{ rgb: RgbImage; scale: number; width: number; height: number }> {
  const image = await loadImage(blob);
  try {
    const area = crop ?? { x: 0, y: 0, w: image.width, h: image.height };
    const scale = Math.min(1, maxSide / Math.max(area.w, area.h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(area.w * scale));
    canvas.height = Math.max(1, Math.round(area.h * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image.source, area.x, area.y, area.w, area.h, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return { rgb: rgbFromRgba(pixels.data, canvas.width, canvas.height), scale, width: image.width, height: image.height };
  } finally {
    image.close();
  }
}
