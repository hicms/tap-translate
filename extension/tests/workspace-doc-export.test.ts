// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseDocument, parseSubtitle } from '../lib/workspace/doc-parse';
import { buildDownload, cueTiming, defaultFormat, exportFormats, type ExportParagraph } from '../lib/workspace/doc-export';
import { readZipEntry } from '../lib/workspace/zip';

const doc = { title: 'My: Report', ext: 'txt' as const, to: 'zh' };
const paragraphs: ExportParagraph[] = [
  { src: 'Hello', dst: '你好' },
  { src: 'Line a\nLine b', dst: '行 a\n行 b' },
  { src: 'Not translated yet', dst: '' },
  { src: '```\ncode\n```', dst: '', skip: true },
];
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const suffix = 'translated';

describe('buildDownload', () => {
  it('writes plain text, with the original kept where there is no translation', () => {
    const out = buildDownload(doc, paragraphs, { format: 'txt', bilingual: false, suffix });
    expect(out.filename).toBe('My_ Report-translated.txt');
    expect(text(out.bytes)).toBe('你好\n\n行 a\n行 b\n\nNot translated yet\n\n```\ncode\n```\n');
  });

  it('pairs original and translation in the bilingual variants', () => {
    expect(text(buildDownload(doc, paragraphs, { format: 'txt', bilingual: true, suffix }).bytes))
      .toBe('Hello\n你好\n\nLine a\nLine b\n行 a\n行 b\n\nNot translated yet\n\n```\ncode\n```\n');
    expect(text(buildDownload(doc, paragraphs.slice(0, 1), { format: 'md', bilingual: true, suffix }).bytes)).toBe('Hello\n\n你好\n');
  });

  it('writes an HTML page that escapes the text', () => {
    const html = text(buildDownload(
      { ...doc, title: 'A <b> & "c"' },
      [{ src: '<script>x</script>', dst: 'a & b\nnext' }, { src: 'code <1>', dst: '', skip: true }],
      { format: 'html', bilingual: true, suffix: 'bilingual' },
    ).bytes);
    expect(html).toContain('<html lang="zh">');
    expect(html).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(html).toContain('<p class="src">&lt;script&gt;x&lt;/script&gt;</p><p class="dst">a &amp; b<br>next</p>');
    expect(html).toContain('<pre>code &lt;1&gt;</pre>');
    expect(html).not.toContain('<script>');
  });

  it('writes a Word file that reads back, dropping characters XML cannot hold', async () => {
    const out = buildDownload(doc, [{ src: 'a', dst: 'b <&> \u0001\tc\nd' }], { format: 'docx', bilingual: false, suffix });
    expect(out.filename.endsWith('.docx')).toBe(true);
    const xml = text((await readZipEntry(out.bytes, 'word/document.xml', 1e6))!);
    expect(xml).toContain('b &lt;&amp;&gt; ');
    expect(xml).not.toContain('\u0001');
    const parsed = await parseDocument(out.bytes, 'out.docx');
    expect(parsed.paragraphs).toEqual([{ src: 'b <&> \tc\nd' }]);
    expect(await readZipEntry(out.bytes, '[Content_Types].xml', 1e6)).not.toBeNull();
    expect(await readZipEntry(out.bytes, '_rels/.rels', 1e6)).not.toBeNull();
  });

  it('puts the original first and the translation in grey italics in a bilingual Word file', async () => {
    const out = buildDownload(doc, [{ src: 'Hello', dst: '你好' }], { format: 'docx', bilingual: true, suffix });
    const parsed = await parseDocument(out.bytes, 'out.docx');
    expect(parsed.paragraphs.map((p) => p.src)).toEqual(['Hello', '你好']);
    expect(text((await readZipEntry(out.bytes, 'word/document.xml', 1e6))!)).toContain('<w:i/>');
  });
});

describe('subtitle export', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello\n\n2\n00:00:04,500 --> 00:00:05,000\nBye\n';
  const cues = (): ExportParagraph[] => parseSubtitle(srt).map((cue, index) => ({ ...cue, dst: ['你好', ''][index]! }));
  const subtitle = { title: 'clip', ext: 'srt' as const, to: 'zh' };

  it('renumbers SRT cues and falls back to the original text', () => {
    expect(text(buildDownload(subtitle, cues(), { format: 'srt', bilingual: false, suffix }).bytes))
      .toBe('1\n00:00:01,000 --> 00:00:03,000\n你好\n\n2\n00:00:04,500 --> 00:00:05,000\nBye\n');
  });

  it('writes WebVTT with a header, dotted times and the original cue ids', () => {
    const vtt = [{ src: 'Hi', dst: '嗨', time: '00:01,5 --> 00:02.000 align:start', cueId: 'intro' }];
    expect(text(buildDownload(subtitle, vtt, { format: 'vtt', bilingual: false, suffix }).bytes))
      .toBe('WEBVTT\n\nintro\n00:00:01.500 --> 00:00:02.000 align:start\n嗨\n');
  });

  it('keeps both lines of a bilingual cue', () => {
    expect(text(buildDownload(subtitle, cues(), { format: 'srt', bilingual: true, suffix }).bytes))
      .toContain('00:00:01,000 --> 00:00:03,000\nHello\n你好\n');
  });

  it('survives a parse and export round trip', () => {
    const again = text(buildDownload(subtitle, parseSubtitle(srt).map((cue) => ({ ...cue, dst: '' })), { format: 'srt', bilingual: false, suffix }).bytes);
    expect(again).toBe(srt);
  });

  it('converts timing lines both ways', () => {
    expect(cueTiming('00:00:01.000 --> 00:00:02.000 line:0', 'srt')).toBe('00:00:01,000 --> 00:00:02,000');
    expect(cueTiming('1:02:03,4 --> 1:02:04,5', 'vtt')).toBe('01:02:03.400 --> 01:02:04.500');
    expect(cueTiming('weird --> times', 'srt')).toBe('weird --> times');
  });
});

describe('export formats', () => {
  it('offers subtitle formats only for subtitle files, and defaults to the source format', () => {
    expect(exportFormats('docx')).toEqual(['txt', 'md', 'html', 'docx']);
    expect(exportFormats('vtt')).toContain('srt');
    expect(defaultFormat('md')).toBe('md');
    expect(defaultFormat('srt')).toBe('srt');
  });
});
