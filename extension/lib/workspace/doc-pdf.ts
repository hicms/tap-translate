// Reads the text layer of a PDF with pdf.js. Scanned PDFs have no text layer; they fail with 'noText'.

import { DocParseError, MAX_PDF_PAGES, type ParsedParagraph } from './doc-model';

export interface PdfTextItem {
  str: string;
  /** PDF text matrix: [a, b, c, d, x, y]. */
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface PdfLine {
  text: string;
  x: number;
  y: number;
  endX: number;
  height: number;
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3040-\u30ff\uac00-\ud7af]/u;
const SENTENCE_END = /[.!?:;。！？：；"”’)\]]$/u;
// A line break moves down by about one line height; a paragraph break by clearly more.
const PARAGRAPH_GAP = 1.6;
// A line that stops well short of the right edge ends its paragraph.
const SHORT_LINE = 0.8;

/** Groups the text pieces of one page into visual lines. */
export function linesFromItems(items: readonly PdfTextItem[]): PdfLine[] {
  const lines: PdfLine[] = [];
  let current: PdfLine | null = null;
  let closed = true;
  for (const item of items) {
    const [, , , , x = 0, y = 0] = item.transform;
    const height = item.height || Math.abs(item.transform[3] ?? 0) || 1;
    if (!item.str && !item.hasEOL) continue;
    if (!closed && current && Math.abs(y - current.y) > Math.min(current.height, height) * 0.5) closed = true;
    if (closed || !current) {
      if (!item.str) continue;
      current = { text: item.str, x, y, endX: x + item.width, height };
      lines.push(current);
    } else {
      current.text += item.str;
      current.endX = Math.max(current.endX, x + item.width);
      current.height = Math.max(current.height, height);
    }
    closed = Boolean(item.hasEOL);
  }
  return lines
    .map((line) => ({ ...line, text: line.text.replace(/\s+/g, ' ').trim() }))
    .filter((line) => line.text);
}

function joinLines(previous: string, next: string): string {
  if (/[A-Za-z]-$/.test(previous) && /^[a-z]/.test(next)) return previous.slice(0, -1) + next;
  const last = previous.at(-1) ?? '';
  const first = next[0] ?? '';
  return CJK.test(last) || CJK.test(first) ? previous + next : `${previous} ${next}`;
}

/** Joins the lines of one page into paragraphs by line spacing and by how far each line reaches. */
export function paragraphsFromLines(lines: readonly PdfLine[]): string[] {
  if (lines.length === 0) return [];
  const left = Math.min(...lines.map((line) => line.x));
  const right = Math.max(...lines.map((line) => line.endX));
  const paragraphs: string[] = [];
  let text = '';
  let previous: PdfLine | null = null;
  for (const line of lines) {
    if (previous && text) {
      const gap = previous.y - line.y;
      const newBlock = gap > Math.max(previous.height, line.height) * PARAGRAPH_GAP || gap < 0;
      const shortEnd = SENTENCE_END.test(previous.text) && previous.endX - left < (right - left) * SHORT_LINE;
      if (newBlock || shortEnd) {
        paragraphs.push(text);
        text = '';
      }
    }
    text = text ? joinLines(text, line.text) : line.text;
    previous = line;
  }
  if (text) paragraphs.push(text);
  return paragraphs;
}

// The legacy build bundles the polyfills (for example Uint8Array.toHex) that older browsers lack.
export type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let loading: Promise<PdfJs> | null = null;

/** pdf.js and its worker are only fetched when a PDF is opened. */
export function loadPdfJs(): Promise<PdfJs> {
  loading ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]);
    // Without a Worker (Node in tests) pdf.js runs its own worker code in place.
    if (typeof Worker !== 'undefined') pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedParagraph[]> {
  const pdfjs = await loadPdfJs();
  // pdf.js takes ownership of the buffer it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES) throw new DocParseError('tooManyPages');
    const paragraphs: ParsedParagraph[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const items = content.items.filter((item): item is typeof item & PdfTextItem => 'str' in item);
      for (const src of paragraphsFromLines(linesFromItems(items))) paragraphs.push({ src });
      page.cleanup();
    }
    if (paragraphs.length === 0) throw new DocParseError('noText');
    return paragraphs;
  } catch (error) {
    if (error instanceof DocParseError) throw error;
    throw new DocParseError('broken');
  } finally {
    await task.destroy();
  }
}
