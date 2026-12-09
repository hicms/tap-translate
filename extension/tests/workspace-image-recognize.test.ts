import { describe, expect, it, vi } from 'vitest';
import type { OcrResult } from '../lib/workspace/ocr/engine';

vi.mock('../lib/workspace/image/file', async (importActual) => ({
  ...(await importActual<typeof import('../lib/workspace/image/file')>()),
  rgbFromBlob: vi.fn(),
}));

const { rgbFromBlob } = await import('../lib/workspace/image/file');
const { UnsupportedLanguageError } = await import('../lib/workspace/image/errors');
const { ocrSupports, recognizeRegions } = await import('../lib/workspace/image/recognize');

const rgb = { width: 100, height: 40, data: new Uint8Array(100 * 40 * 3) };
const result = (lines: OcrResult['lines']): OcrResult => ({ width: 100, height: 40, lines });

describe('recognizeRegions', () => {
  it('maps boxes found in a shrunk image back to the original size', async () => {
    vi.mocked(rgbFromBlob).mockResolvedValue({ rgb, scale: 0.5, width: 200, height: 80 });
    const client = { recognize: vi.fn(async () => result([{ text: 'Hello world', confidence: 99, x: 10, y: 5, w: 50, h: 10 }])) };
    const regions = await recognizeRegions(new Blob(), 'en', { client });
    expect(regions).toEqual([{ x: 20, y: 10, w: 100, h: 20, src: 'Hello world', dst: '' }]);
  });

  it('offsets boxes by the crop and keeps them inside the image', async () => {
    vi.mocked(rgbFromBlob).mockResolvedValue({ rgb, scale: 1, width: 200, height: 80 });
    const client = { recognize: vi.fn(async () => result([{ text: 'Cropped text', confidence: 90, x: 60, y: 30, w: 100, h: 30 }])) };
    const [region] = await recognizeRegions(new Blob(), 'auto', { client, crop: { x: 100, y: 20, w: 100, h: 60 } });
    expect(region).toMatchObject({ x: 160, y: 50, w: 40, h: 30 });
  });

  it('drops weak and meaningless lines', async () => {
    vi.mocked(rgbFromBlob).mockResolvedValue({ rgb, scale: 1, width: 100, height: 40 });
    const client = { recognize: vi.fn(async () => result([
      { text: 'noise', confidence: 10, x: 0, y: 0, w: 40, h: 10 },
      { text: '...', confidence: 99, x: 0, y: 20, w: 40, h: 10 },
    ])) };
    expect(await recognizeRegions(new Blob(), 'en', { client })).toEqual([]);
  });

  it('refuses a language the dictionary cannot read before any work', async () => {
    const client = { recognize: vi.fn() };
    await expect(recognizeRegions(new Blob(), 'ko', { client })).rejects.toBeInstanceOf(UnsupportedLanguageError);
    expect(client.recognize).not.toHaveBeenCalled();
    expect(ocrSupports('ja')).toBe(true);
    expect(ocrSupports('ru')).toBe(false);
  });
});
