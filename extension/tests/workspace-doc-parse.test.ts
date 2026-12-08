// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { DocParseError, MAX_PARAGRAPHS } from '../lib/workspace/doc-model';
import { decodeText, parseDocument, parseHtml, parsePlain, parseSubtitle, splitParagraph } from '../lib/workspace/doc-parse';
import { bytesOf, docxWith } from './helpers/doc-files';

describe('decodeText', () => {
  it('strips a UTF-8 BOM and reads UTF-16 files', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toBe('hi');
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]))).toBe('hi');
  });

  it('falls back to GBK when the bytes are not valid UTF-8', () => {
    expect(decodeText(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]))).toBe('你好');
  });

  it('honors a charset an HTML file declares', () => {
    const head = bytesOf('<meta charset="gbk"><p>');
    const bytes = new Uint8Array([...head, 0xc4, 0xe3]);
    expect(decodeText(bytes)).toContain('你');
  });
});

describe('parsePlain', () => {
  it('splits on blank lines and keeps line breaks inside a paragraph', () => {
    expect(parsePlain('one\r\ntwo\r\n\r\n\r\n  \nthree\n', false).map((p) => p.src)).toEqual(['one\ntwo', 'three']);
  });

  it('keeps fenced code blocks whole and untranslated in Markdown', () => {
    const md = 'Intro\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n~~~\nopen fence\n';
    expect(parsePlain(md, true)).toEqual([
      { src: 'Intro' },
      { src: '```js\nconst a = 1;\n\nconst b = 2;\n```', skip: true },
      { src: '~~~\nopen fence', skip: true },
    ]);
  });

  it('does not treat fences as code in plain text', () => {
    expect(parsePlain('```\nx\n\ny\n```', false)).toEqual([{ src: '```\nx' }, { src: 'y\n```' }]);
  });
});

describe('splitParagraph', () => {
  it('leaves short text alone and cuts long text at sentence ends', () => {
    expect(splitParagraph('short', 100)).toEqual(['short']);
    const sentence = 'This is one sentence. ';
    const pieces = splitParagraph(sentence.repeat(10).trim(), 60);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((piece) => piece.length <= 60 && piece.endsWith('.'))).toBe(true);
    expect(pieces.join(' ')).toBe(sentence.repeat(10).trim());
  });

  it('hard-cuts text without breaks and never splits a surrogate pair', () => {
    const pieces = splitParagraph('😀'.repeat(50), 11);
    expect(pieces.join('')).toBe('😀'.repeat(50));
    expect(pieces.every((piece) => [...piece].every((char) => char === '😀'))).toBe(true);
  });
});

describe('parseSubtitle', () => {
  const srt = '1\r\n00:00:01,000 --> 00:00:03,000\r\nHello\r\nworld\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,500\r\nBye\r\n';

  it('reads SRT cues with multi-line text', () => {
    expect(parseSubtitle(srt)).toEqual([
      { src: 'Hello\nworld', time: '00:00:01,000 --> 00:00:03,000' },
      { src: 'Bye', time: '00:00:04,000 --> 00:00:05,500' },
    ]);
  });

  it('reads WebVTT, skipping the header and notes and keeping cue ids', () => {
    const vtt = 'WEBVTT\n\nNOTE a comment\n\nintro\n00:01.000 --> 00:02.000 align:start\nFirst\n\n00:03.000 --> 00:04.000\nSecond';
    expect(parseSubtitle(vtt)).toEqual([
      { src: 'First', time: '00:01.000 --> 00:02.000 align:start', cueId: 'intro' },
      { src: 'Second', time: '00:03.000 --> 00:04.000' },
    ]);
  });

  it('drops cues without text', () => {
    expect(parseSubtitle('1\n00:00:01,000 --> 00:00:02,000\n\n\n2\n00:00:03,000 --> 00:00:04,000\nKept')).toHaveLength(1);
  });
});

describe('parseHtml', () => {
  it('takes the title and the text of block elements, ignoring scripts and nested blocks', () => {
    const html = `<html><head><title> My  Page </title><style>p{}</style></head><body>
      <script>var x = 1;</script><h1>Heading</h1><p>First<br>second  line</p>
      <ul><li>Item <b>one</b></li><li>---</li></ul><blockquote><p>Quoted</p></blockquote><noscript>no js</noscript></body></html>`;
    expect(parseHtml(html)).toEqual({
      title: 'My Page',
      paragraphs: [{ src: 'Heading' }, { src: 'First\nsecond line' }, { src: 'Item one' }, { src: 'Quoted' }],
    });
  });

  it('falls back to the body text when there are no block elements', () => {
    expect(parseHtml('<body>Just some text<br><br>and more</body>').paragraphs.map((p) => p.src)).toEqual(['Just some textand more']);
  });
});

describe('parseDocument', () => {
  it('reads a .docx: paragraphs, tabs, breaks and XML entities', async () => {
    const body = '<w:p><w:pPr/><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>a</w:t><w:tab/><w:t xml:space="preserve">b</w:t><w:br/><w:t>c&#33;</w:t></w:r></w:p><w:p><w:r><w:t> </w:t></w:r></w:p>';
    const parsed = await parseDocument(docxWith(body), 'Report.docx');
    expect(parsed.ext).toBe('docx');
    expect(parsed.title).toBe('Report');
    expect(parsed.paragraphs).toEqual([{ src: 'Hello & welcome' }, { src: 'a\tb\nc!' }]);
  });

  it('rejects a .docx that is not a Word archive', async () => {
    await expect(parseDocument(bytesOf('plain text'), 'fake.docx')).rejects.toMatchObject({ code: 'broken' });
    await expect(parseDocument(docxWith('').slice(0, 20), 'cut.docx')).rejects.toMatchObject({ code: 'broken' });
  });

  it('uses the HTML title and the file name otherwise, and detects the sample', async () => {
    const html = await parseDocument(bytesOf('<title>Doc T</title><p>Body text</p>'), 'page.htm');
    expect(html).toMatchObject({ title: 'Doc T', ext: 'html', sample: 'Body text' });
    const plain = await parseDocument(bytesOf('Some words here.'), 'notes.txt');
    expect(plain).toMatchObject({ title: 'notes', ext: 'txt', paragraphs: [{ src: 'Some words here.' }] });
  });

  it('rejects unsupported, oversized, empty and too long files', async () => {
    const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (error: unknown) => (error as DocParseError).code);
    expect(await code(parseDocument(bytesOf('x'), 'photo.png'))).toBe('unsupported');
    expect(await code(parseDocument(new Uint8Array(5 * 1024 * 1024 + 1), 'big.srt'))).toBe('tooLarge');
    expect(await code(parseDocument(bytesOf('  \n\n '), 'empty.txt'))).toBe('empty');
    expect(await code(parseDocument(bytesOf('```\ncode only\n```'), 'code.md'))).toBe('empty');
    const many = Array.from({ length: MAX_PARAGRAPHS + 1 }, (_, index) => `line ${index}`).join('\n\n');
    expect(await code(parseDocument(bytesOf(many), 'many.txt'))).toBe('tooLong');
  });

  it('cuts overlong paragraphs but never subtitle cues', async () => {
    const long = `${'Word. '.repeat(2000)}`.trim();
    const parsed = await parseDocument(bytesOf(long), 'long.txt');
    expect(parsed.paragraphs.length).toBeGreaterThan(2);
    expect(parsed.paragraphs.every((p) => p.src.length <= 4000)).toBe(true);
    const cue = await parseDocument(bytesOf(`1\n00:00:01,000 --> 00:00:02,000\n${long}`), 'long.srt');
    expect(cue.paragraphs).toHaveLength(1);
  });
});
