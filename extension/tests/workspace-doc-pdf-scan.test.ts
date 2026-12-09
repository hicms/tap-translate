import { describe, expect, it, vi } from 'vitest';
import { documentFromScan } from '../lib/workspace/doc-parse';
import { MAX_PDF_PAGES } from '../lib/workspace/doc-model';
import { readingOrder, readScannedPdf } from '../lib/workspace/doc-pdf-scan';
import type { TextBlock } from '../lib/workspace/image/group';
import type { RgbImage } from '../lib/workspace/ocr/image';
import { makePdf } from './helpers/make-pdf';

const block = (text: string, x: number, y: number, h = 20): TextBlock => ({ text, x, y, w: 100, h, confidence: 90, lineCount: 1 });
const blank = (): RgbImage => ({ width: 2, height: 2, data: new Uint8Array(12) });
const pagesOf = (count: number) => makePdf(Array.from({ length: count }, () => []));

describe('readingOrder', () => {
  it('goes top to bottom and, on one line, left to right', () => {
    const order = readingOrder([block('c', 10, 300), block('b', 200, 102), block('a', 10, 100)]);
    expect(order.map((item) => item.text)).toEqual(['a', 'b', 'c']);
  });
});

describe('readScannedPdf', () => {
  it('reads the pages in order and makes a paragraph of every block', async () => {
    const pageCalls: number[] = [];
    const recognize = vi.fn(async () => {
      pageCalls.push(pageCalls.length + 1);
      return [block(`p${pageCalls.length} second`, 10, 200), block(`p${pageCalls.length} first`, 10, 50)];
    });
    const progress: Array<[number, number]> = [];
    const out = await readScannedPdf(pagesOf(2), { render: async () => blank(), recognize, onProgress: (done, total) => progress.push([done, total]) });
    expect(out.map((paragraph) => paragraph.src)).toEqual(['p1 first', 'p1 second', 'p2 first', 'p2 second']);
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it('says there is no text when nothing is found on any page', async () => {
    await expect(readScannedPdf(pagesOf(1), { render: async () => blank(), recognize: async () => [] })).rejects.toMatchObject({ code: 'noText' });
  });

  it('refuses a PDF with too many pages before drawing any', async () => {
    const render = vi.fn(async () => blank());
    await expect(readScannedPdf(pagesOf(MAX_PDF_PAGES + 1), { render, recognize: async () => [] })).rejects.toMatchObject({ code: 'tooManyPages' });
    expect(render).not.toHaveBeenCalled();
  });

  it('reports a file that is not a PDF as broken', async () => {
    await expect(readScannedPdf(new TextEncoder().encode('%PDF-1.4 nope'), { render: async () => blank(), recognize: async () => [] }))
      .rejects.toMatchObject({ code: 'broken' });
  });

  it('stops between pages when cancelled', async () => {
    const controller = new AbortController();
    const recognize = vi.fn(async () => {
      controller.abort();
      return [block('x', 0, 0)];
    });
    await expect(readScannedPdf(pagesOf(3), { render: async () => blank(), recognize, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(recognize).toHaveBeenCalledTimes(1);
  });
});

describe('documentFromScan', () => {
  it('builds a document from the recognized paragraphs', () => {
    const parsed = documentFromScan('Scan 1.pdf', [{ src: 'Hello world.' }, { src: 'Second.' }]);
    expect(parsed).toMatchObject({ title: 'Scan 1', ext: 'pdf', sample: 'Hello world.\nSecond.' });
    expect(parsed.paragraphs).toHaveLength(2);
  });
});
