// Turns an uploaded file into the paragraphs the translation queue works on. Runs in the page because
// HTML parsing needs a DOM, which the extension's service worker does not have.

import {
  DETECT_SAMPLE_CHARS, DocParseError, MAX_DOC_BYTES, MAX_PARAGRAPHS, MAX_PARAGRAPH_CHARS, MAX_SUBTITLE_BYTES,
  docExtOf, isSubtitleExt, stemOf, type DocExt, type ParsedDocument, type ParsedParagraph,
} from './doc-model';
import { readZipEntry, ZipError } from './zip';

const MAX_DOCX_XML_BYTES = 64 * 1024 * 1024;
const HTML_BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,figcaption,dt,dd,pre,summary,caption';
const HTML_NOISE = 'script,style,noscript,template,svg,iframe,head';
const HAS_WORD = /[\p{L}\p{N}]/u;

function decodeWith(label: string, bytes: Uint8Array, fatal: boolean): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

function declaredCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? null;
}

/** BOM first, then a charset the file declares, then strict UTF-8, then GBK for legacy Chinese files. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const declared = declaredCharset(bytes);
  if (declared && !/^utf-?8$/i.test(declared)) {
    const text = decodeWith(declared, bytes, false);
    if (text !== null) return text;
  }
  return decodeWith('utf-8', bytes, true) ?? decodeWith('gbk', bytes, false) ?? new TextDecoder().decode(bytes);
}

const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, '\n');

function lastBreak(window: string): number {
  const newline = window.lastIndexOf('\n');
  let sentence = -1;
  for (const match of window.matchAll(/[.!?;。！？；]["')\]”’]*\s?/g)) sentence = match.index + match[0].length;
  return Math.max(newline + 1, sentence);
}

/** Cuts a long paragraph at line or sentence ends into pieces of at most `max` characters. */
export function splitParagraph(text: string, max = MAX_PARAGRAPH_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = lastBreak(rest.slice(0, max));
    if (cut < max / 2) {
      cut = max;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    }
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function isFenceClose(line: string, fence: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence[0]);
}

export function parsePlain(text: string, markdown: boolean): ParsedParagraph[] {
  const blocks: ParsedParagraph[] = [];
  let lines: string[] = [];
  const flush = () => {
    const joined = lines.join('\n').trim();
    if (joined) blocks.push({ src: joined });
    lines = [];
  };
  let fence: string | null = null;
  let code: string[] = [];
  for (const line of normalizeNewlines(text).split('\n')) {
    if (markdown && fence) {
      code.push(line);
      if (isFenceClose(line, fence)) {
        blocks.push({ src: code.join('\n'), skip: true });
        fence = null;
        code = [];
      }
      continue;
    }
    const opening = markdown ? /^\s{0,3}(`{3,}|~{3,})/.exec(line) : null;
    if (opening) {
      flush();
      fence = opening[1]!;
      code = [line];
    } else if (line.trim()) {
      lines.push(line);
    } else {
      flush();
    }
  }
  if (fence) blocks.push({ src: code.join('\n').trimEnd(), skip: true });
  flush();
  return blocks;
}

export function parseSubtitle(text: string): ParsedParagraph[] {
  const cues: ParsedParagraph[] = [];
  for (const block of normalizeNewlines(text).replace(/^\ufeff/, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((line) => line.includes('-->'));
    if (at < 0) continue;
    const body = lines.slice(at + 1).join('\n').trim();
    if (!body) continue;
    const cue: ParsedParagraph = { src: body, time: lines[at]!.trim() };
    const label = lines[0]!.trim();
    if (at > 0 && label && !/^\d+$/.test(label)) cue.cueId = label;
    cues.push(cue);
  }
  return cues;
}

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

export function parseHtml(html: string): { title: string; paragraphs: ParsedParagraph[] } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = squash(doc.title);
  doc.querySelectorAll(HTML_NOISE).forEach((node) => node.remove());
  const paragraphs: ParsedParagraph[] = [];
  for (const block of doc.body.querySelectorAll(HTML_BLOCKS)) {
    if (block.querySelector(HTML_BLOCKS)) continue;
    block.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    const lines = (block.textContent ?? '').split('\n').map(squash).filter(Boolean);
    const text = lines.join('\n');
    if (HAS_WORD.test(text)) paragraphs.push({ src: text });
  }
  if (paragraphs.length === 0) return { title, paragraphs: parsePlain(doc.body.textContent ?? '', false) };
  return { title, paragraphs };
}

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1]!.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return XML_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

export async function parseDocx(bytes: Uint8Array): Promise<ParsedParagraph[]> {
  let xml: Uint8Array | null;
  try {
    xml = await readZipEntry(bytes, 'word/document.xml', MAX_DOCX_XML_BYTES);
  } catch (error) {
    throw new DocParseError(error instanceof ZipError && error.reason === 'tooLarge' ? 'tooLarge' : 'broken');
  }
  if (!xml) throw new DocParseError('broken');
  const paragraphs: ParsedParagraph[] = [];
  for (const [paragraph] of new TextDecoder().decode(xml).matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    let text = '';
    for (const token of paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/?>/g)) {
      if (token[1] !== undefined) text += decodeXml(token[1]);
      else text += token[0].startsWith('<w:tab') ? '\t' : '\n';
    }
    text = text.trim();
    if (text) paragraphs.push({ src: text });
  }
  return paragraphs;
}

function ensureParagraphs(paragraphs: ParsedParagraph[]): ParsedParagraph[] {
  const split = paragraphs.flatMap((paragraph): ParsedParagraph[] => (
    paragraph.skip || paragraph.time ? [paragraph] : splitParagraph(paragraph.src).map((src) => ({ ...paragraph, src }))
  ));
  if (!split.some((paragraph) => !paragraph.skip)) throw new DocParseError('empty');
  if (split.length > MAX_PARAGRAPHS) throw new DocParseError('tooLong');
  return split;
}

/** Reads one uploaded file. Throws a DocParseError when it cannot be used. */
export async function parseDocument(bytes: Uint8Array, filename: string): Promise<ParsedDocument> {
  const ext: DocExt | null = docExtOf(filename);
  if (!ext) throw new DocParseError('unsupported');
  if (bytes.length > (isSubtitleExt(ext) ? MAX_SUBTITLE_BYTES : MAX_DOC_BYTES)) throw new DocParseError('tooLarge');

  const stem = stemOf(filename) || filename;
  let title = stem;
  let paragraphs: ParsedParagraph[];
  if (ext === 'docx') {
    paragraphs = await parseDocx(bytes);
  } else if (ext === 'pdf') {
    paragraphs = await (await import('./doc-pdf')).parsePdf(bytes);
  } else {
    const text = decodeText(bytes);
    if (ext === 'srt' || ext === 'vtt') {
      paragraphs = parseSubtitle(text);
    } else if (ext === 'html') {
      const parsed = parseHtml(text);
      title = parsed.title || stem;
      paragraphs = parsed.paragraphs;
    } else {
      paragraphs = parsePlain(text, ext === 'md');
    }
  }
  return assemble(ext, title, paragraphs);
}

function assemble(ext: DocExt, title: string, paragraphs: ParsedParagraph[]): ParsedDocument {
  const ready = ensureParagraphs(paragraphs);
  const sample = ready.filter((paragraph) => !paragraph.skip).map((paragraph) => paragraph.src).join('\n').slice(0, DETECT_SAMPLE_CHARS);
  return { title, ext, paragraphs: ready, sample };
}

/** A PDF whose text was read from page images instead of its text layer. */
export function documentFromScan(filename: string, paragraphs: ParsedParagraph[]): ParsedDocument {
  return assemble('pdf', stemOf(filename) || filename, paragraphs);
}
