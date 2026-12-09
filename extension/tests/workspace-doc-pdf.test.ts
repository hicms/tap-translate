import { describe, expect, it } from 'vitest';
import { DocParseError, MAX_PDF_PAGES } from '../lib/workspace/doc-model';
import { linesFromItems, paragraphsFromLines, type PdfLine, type PdfTextItem } from '../lib/workspace/doc-pdf';
import { parseDocument } from '../lib/workspace/doc-parse';
import { defaultFormat, exportFormats } from '../lib/workspace/doc-export';
import { makePdf } from './helpers/make-pdf';

const item = (str: string, x: number, y: number, hasEOL = false, width = str.length * 6): PdfTextItem => (
  { str, transform: [12, 0, 0, 12, x, y], width, height: 12, hasEOL }
);

const line = (text: string, y: number, endX = 500, x = 50): PdfLine => ({ text, x, y, endX, height: 12 });

describe('linesFromItems', () => {
  it('joins pieces on one baseline and splits lines at a new baseline', () => {
    const lines = linesFromItems([item('Hello ', 50, 700), item('world', 86, 700, true), item('Second', 50, 686, true)]);
    expect(lines.map((entry) => entry.text)).toEqual(['Hello world', 'Second']);
  });

  it('ignores empty pieces and collapses whitespace', () => {
    const lines = linesFromItems([item('', 50, 700), item('a   b', 50, 700, true), item('', 0, 0, true)]);
    expect(lines.map((entry) => entry.text)).toEqual(['a b']);
  });
});

describe('paragraphsFromLines', () => {
  it('keeps wrapped lines together and joins English with a space', () => {
    expect(paragraphsFromLines([line('The quick brown fox', 700), line('jumps over the dog.', 686)]))
      .toEqual(['The quick brown fox jumps over the dog.']);
  });

  it('splits at a large vertical gap', () => {
    expect(paragraphsFromLines([line('First block', 700), line('Second block', 650)])).toEqual(['First block', 'Second block']);
  });

  it('splits after a sentence that stops well before the right edge', () => {
    expect(paragraphsFromLines([line('A full line of text that runs wide', 700), line('Short end.', 686, 120), line('Next paragraph starts', 672)]))
      .toEqual(['A full line of text that runs wide Short end.', 'Next paragraph starts']);
  });

  it('removes a hyphen at the line end and does not add spaces between Chinese lines', () => {
    expect(paragraphsFromLines([line('inter-', 700), line('national', 686)])).toEqual(['international']);
    expect(paragraphsFromLines([line('这是第一行', 700), line('这是第二行', 686)])).toEqual(['这是第一行这是第二行']);
  });

  it('returns nothing for no lines', () => {
    expect(paragraphsFromLines([])).toEqual([]);
  });
});

describe('parseDocument for PDF', () => {
  it('reads the text of every page as paragraphs', async () => {
    const bytes = makePdf([
      [{ text: 'Hello PDF world.', x: 72, y: 700 }, { text: 'Second block here.', x: 72, y: 600 }],
      [{ text: 'Page two text.', x: 72, y: 700 }],
    ]);
    const parsed = await parseDocument(bytes, 'Report.PDF');
    expect(parsed.ext).toBe('pdf');
    expect(parsed.title).toBe('Report');
    expect(parsed.paragraphs.map((paragraph) => paragraph.src)).toEqual(['Hello PDF world.', 'Second block here.', 'Page two text.']);
    expect(parsed.sample).toContain('Page two text.');
  });

  it('reports a PDF without any text as noText', async () => {
    await expect(parseDocument(makePdf([[]]), 'scan.pdf')).rejects.toMatchObject({ code: 'noText' });
  });

  it('reports more pages than the limit', async () => {
    const pages = Array.from({ length: MAX_PDF_PAGES + 1 }, () => [{ text: 'x', x: 72, y: 700 }]);
    await expect(parseDocument(makePdf(pages), 'long.pdf')).rejects.toMatchObject({ code: 'tooManyPages' });
  });

  it('reports a damaged file as broken', async () => {
    const error = await parseDocument(new TextEncoder().encode('%PDF-1.4 not really'), 'bad.pdf').catch((reason) => reason);
    expect(error).toBeInstanceOf(DocParseError);
    expect(error.code).toBe('broken');
  });

  it('exports a PDF translation as plain text first', () => {
    expect(defaultFormat('pdf')).toBe('txt');
    expect(exportFormats('pdf')).toEqual(['txt', 'md', 'html', 'docx']);
  });
});
