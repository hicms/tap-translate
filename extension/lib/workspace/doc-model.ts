// Shared vocabulary of the document and subtitle translation: what a file may be, and what a parsed one looks like.

export const DOC_EXTS = ['txt', 'md', 'html', 'docx', 'pdf', 'srt', 'vtt'] as const;
export type DocExt = (typeof DOC_EXTS)[number];

export const SUBTITLE_EXTS: readonly DocExt[] = ['srt', 'vtt'];

export const MAX_DOC_BYTES = 20 * 1024 * 1024;
export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_PAGES = 300;
export const MAX_PARAGRAPHS = 2000;
/** A paragraph longer than this is cut at line or sentence ends so one request stays small. */
export const MAX_PARAGRAPH_CHARS = 4000;
/** Characters sampled to detect the source language. */
export const DETECT_SAMPLE_CHARS = 3000;

const EXT_ALIASES: Record<string, DocExt> = { htm: 'html', markdown: 'md' };

/** The lower-case extension of a file name, without the dot; '' when there is none. */
export function extOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot < 0 ? '' : filename.slice(dot + 1).toLowerCase();
}

/** The supported kind a file extension stands for, or null when the extension is not supported. */
export function docExtOf(filename: string): DocExt | null {
  const ext = extOf(filename);
  const normalized = EXT_ALIASES[ext] ?? ext;
  return (DOC_EXTS as readonly string[]).includes(normalized) ? (normalized as DocExt) : null;
}

export function isSubtitleExt(ext: string): boolean {
  return (SUBTITLE_EXTS as readonly string[]).includes(ext);
}

/** The name without its extension. */
export function stemOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).trim();
}

export interface ParsedParagraph {
  src: string;
  /** Kept as is and never sent for translation, such as a fenced code block. */
  skip?: boolean;
  /** Subtitle cue timing line, e.g. "00:00:01,000 --> 00:00:03,000". */
  time?: string;
  /** Subtitle cue identifier that is not a plain counter. */
  cueId?: string;
}

export interface ParsedDocument {
  title: string;
  ext: DocExt;
  paragraphs: ParsedParagraph[];
  /** The start of the text, for source language detection. */
  sample: string;
}

export type DocParseErrorCode = 'unsupported' | 'tooLarge' | 'empty' | 'tooLong' | 'broken' | 'noText' | 'tooManyPages';

export class DocParseError extends Error {
  constructor(readonly code: DocParseErrorCode) {
    super(`document: ${code}`);
    this.name = 'DocParseError';
  }
}
