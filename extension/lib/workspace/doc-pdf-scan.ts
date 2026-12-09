// Reads a PDF that has no text layer: every page is drawn, its text is recognized and the blocks become paragraphs.

import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { DocParseError, MAX_PDF_PAGES, type ParsedParagraph } from './doc-model';
import { loadPdfJs } from './doc-pdf';
import type { TextBlock } from './image/group';
import { recognizeBlocks } from './image/recognize';
import { rgbFromRgba, type RgbImage } from './ocr/image';

// About 190 dpi on a letter or A4 page: sharp enough for body text, small enough to read in a few seconds.
const TARGET_SIDE = 2200;

export interface ScanOptions {
  signal?: AbortSignal;
  /** Pages read so far, out of all pages. */
  onProgress?: (done: number, total: number) => void;
  from?: string;
  /** Draws a page as pixels; the canvas by default. */
  render?: (page: PDFPageProxy) => Promise<RgbImage>;
  /** Finds the text blocks of a drawn page; the on-device recognizer by default. */
  recognize?: (image: RgbImage, signal?: AbortSignal) => Promise<TextBlock[]>;
}

async function renderPage(page: PDFPageProxy): Promise<RgbImage> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: TARGET_SIDE / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  // A page has no background of its own; transparent pixels would read as black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  return rgbFromRgba(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

/** Top to bottom, and left to right within a row of blocks that sit on about the same line. */
export function readingOrder(blocks: readonly TextBlock[]): TextBlock[] {
  return [...blocks].sort((a, b) => {
    const sameRow = Math.abs(a.y - b.y) < Math.min(a.h, b.h) / 2;
    return sameRow ? a.x - b.x : a.y - b.y;
  });
}

export async function readScannedPdf(bytes: Uint8Array, options: ScanOptions = {}): Promise<ParsedParagraph[]> {
  const { signal, onProgress } = options;
  const render = options.render ?? renderPage;
  const recognize = options.recognize ?? ((image, abort) => recognizeBlocks(image, options.from ?? 'auto', { signal: abort }));
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const pdf = await task.promise.catch(() => { throw new DocParseError('broken'); });
    if (pdf.numPages > MAX_PDF_PAGES) throw new DocParseError('tooManyPages');
    const paragraphs: ParsedParagraph[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      signal?.throwIfAborted();
      onProgress?.(number - 1, pdf.numPages);
      const page = await pdf.getPage(number);
      try {
        const image = await render(page);
        for (const block of readingOrder(await recognize(image, signal))) paragraphs.push({ src: block.text });
      } finally {
        page.cleanup();
      }
    }
    onProgress?.(pdf.numPages, pdf.numPages);
    if (paragraphs.length === 0) throw new DocParseError('noText');
    return paragraphs;
  } finally {
    await task.destroy();
  }
}
