// Builds the downloadable file of a translated document: plain text, Markdown, HTML, Word or a subtitle file.

import { isSubtitleExt, type DocExt } from './doc-model';
import { safeFileName } from './download';
import { writeZip } from './zip';

export type ExportFormat = 'txt' | 'md' | 'html' | 'docx' | 'srt' | 'vtt';

export interface ExportParagraph {
  src: string;
  dst: string;
  skip?: boolean;
  time?: string;
  cueId?: string;
}

export interface ExportDocument {
  title: string;
  ext: DocExt;
  /** Target language code, written to the HTML page's lang attribute. */
  to: string;
}

export interface BuiltDownload {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

const MIME: Record<ExportFormat, string> = {
  txt: 'text/plain;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
  html: 'text/html;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  srt: 'application/x-subrip;charset=utf-8',
  vtt: 'text/vtt;charset=utf-8',
};

export function exportFormats(ext: DocExt): ExportFormat[] {
  return isSubtitleExt(ext) ? ['txt', 'md', 'html', 'docx', 'srt', 'vtt'] : ['txt', 'md', 'html', 'docx'];
}

/** The format that matches the source file; a PDF cannot be written back, so it becomes plain text. */
export function defaultFormat(ext: DocExt): ExportFormat {
  return ext === 'pdf' ? 'txt' : ext;
}

/** The translation, or the original when a paragraph has none (not translated yet, or skipped on purpose). */
const translated = (paragraph: ExportParagraph) => (paragraph.dst.trim() ? paragraph.dst : paragraph.src);

/** What a paragraph contributes as lines of text: the translation, or the pair of original and translation. */
function parts(paragraph: ExportParagraph, bilingual: boolean): string[] {
  if (!bilingual || paragraph.skip || !paragraph.dst.trim()) return [translated(paragraph)];
  return [paragraph.src, paragraph.dst];
}

function plain(paragraphs: readonly ExportParagraph[], bilingual: boolean, separator: string): string {
  return `${paragraphs.map((paragraph) => parts(paragraph, bilingual).join(separator)).join('\n\n')}\n`;
}

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const htmlLines = (value: string) => escapeHtml(value).replace(/\n/g, '<br>');

const HTML_STYLE = 'body{max-width:760px;margin:2rem auto;padding:0 1rem;font:16px/1.7 system-ui,sans-serif;color:#1f2328}'
  + 'h1{font-size:1.6rem}.pair{margin:0 0 1.2rem}.pair .src{color:#656d76;margin:0}.pair .dst{margin:.2rem 0 0}'
  + 'pre{background:#f6f8fa;padding:.8rem;overflow:auto}';

function html(doc: ExportDocument, paragraphs: readonly ExportParagraph[], bilingual: boolean): string {
  const body = paragraphs.map((paragraph) => {
    if (paragraph.skip) return `<pre>${escapeHtml(paragraph.src)}</pre>`;
    const [first, second] = parts(paragraph, bilingual);
    if (second === undefined) return `<p>${htmlLines(first!)}</p>`;
    return `<div class="pair"><p class="src">${htmlLines(first!)}</p><p class="dst">${htmlLines(second)}</p></div>`;
  }).join('\n');
  return `<!doctype html>\n<html lang="${escapeHtml(doc.to)}">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(doc.title)}</title>\n`
    + `<style>${HTML_STYLE}</style>\n</head>\n<body>\n<h1>${escapeHtml(doc.title)}</h1>\n${body}\n</body>\n</html>\n`;
}

/** XML 1.0 forbids most control characters, so they are dropped rather than written. */
function xmlText(value: string): string {
  const clean = [...value].filter((char) => {
    const code = char.charCodeAt(0);
    return code >= 32 || code === 9 || code === 10 || code === 13;
  }).join('');
  return clean.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function wordRuns(value: string, style: string): string {
  const runs = xmlText(value).split('\n').map((line) => line.split('\t').map((cell) => (
    `<w:r>${style}<w:t xml:space="preserve">${cell}</w:t></w:r>`
  )).join(`<w:r>${style}<w:tab/></w:r>`));
  return runs.join(`<w:r>${style}<w:br/></w:r>`);
}

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const TRANSLATION_STYLE = '<w:rPr><w:i/><w:color w:val="666666"/></w:rPr>';

function docx(paragraphs: readonly ExportParagraph[], bilingual: boolean): Uint8Array {
  const body = paragraphs.flatMap((paragraph) => {
    const [first, second] = parts(paragraph, bilingual);
    const lines = [`<w:p>${wordRuns(first!, '')}</w:p>`];
    if (second !== undefined) lines.push(`<w:p>${wordRuns(second, TRANSLATION_STYLE)}</w:p>`);
    return lines;
  }).join('');
  const page = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';
  const encoder = new TextEncoder();
  return writeZip([
    {
      name: '[Content_Types].xml',
      data: encoder.encode(`${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '</Types>'),
    },
    {
      name: '_rels/.rels',
      data: encoder.encode(`${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '</Relationships>'),
    },
    {
      name: 'word/document.xml',
      data: encoder.encode(`${XML_HEAD}<w:document xmlns:w="${WORD_NS}"><w:body>${body}${page}</w:body></w:document>`),
    },
  ]);
}

const CUE_TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/;

function clock(value: string, format: 'srt' | 'vtt'): string {
  const match = CUE_TIME.exec(value);
  if (!match) return value;
  const [, hours = '0', minutes, seconds, fraction] = match;
  const pad = (digits: string, length: number) => digits.padStart(length, '0');
  return `${pad(hours, 2)}:${pad(minutes!, 2)}:${seconds}${format === 'srt' ? ',' : '.'}${fraction!.padEnd(3, '0')}`;
}

/** A cue timing line in the target format: SRT writes commas and no settings, VTT writes dots and keeps them. */
export function cueTiming(line: string, format: 'srt' | 'vtt'): string {
  const [start = '', rest = ''] = line.split('-->');
  const [stop = '', ...settings] = rest.trim().split(/\s+/);
  const range = `${clock(start.trim(), format)} --> ${clock(stop, format)}`;
  return format === 'vtt' && settings.length > 0 ? `${range} ${settings.join(' ')}` : range;
}

function subtitles(paragraphs: readonly ExportParagraph[], bilingual: boolean, format: 'srt' | 'vtt'): string {
  const cues = paragraphs.filter((paragraph) => paragraph.time).map((paragraph, index) => {
    const lines = [cueTiming(paragraph.time!, format), ...parts(paragraph, bilingual).flatMap((part) => part.split('\n'))];
    if (format === 'srt') lines.unshift(String(index + 1));
    else if (paragraph.cueId) lines.unshift(paragraph.cueId);
    return lines.join('\n');
  });
  return format === 'vtt' ? `WEBVTT\n\n${cues.join('\n\n')}\n` : `${cues.join('\n\n')}\n`;
}

export function buildDownload(
  doc: ExportDocument,
  paragraphs: readonly ExportParagraph[],
  options: { format: ExportFormat; bilingual: boolean; /** Localized word for the file name: "translated" or "bilingual". */ suffix: string },
): BuiltDownload {
  const { format, bilingual } = options;
  let bytes: Uint8Array;
  if (format === 'docx') {
    bytes = docx(paragraphs, bilingual);
  } else {
    let content: string;
    if (format === 'html') content = html(doc, paragraphs, bilingual);
    else if (format === 'srt' || format === 'vtt') content = subtitles(paragraphs, bilingual, format);
    else content = plain(paragraphs, bilingual, format === 'md' ? '\n\n' : '\n');
    bytes = new TextEncoder().encode(content);
  }
  return {
    filename: `${safeFileName(doc.title, 'document')}-${options.suffix}.${format}`,
    mime: MIME[format],
    bytes,
  };
}
