// Prompt construction for the workspace's text, document and subtitle translation.
// This is deliberately separate from lib/provider/prompt.ts: that module asks for a
// JSON array of many page fragments, this one translates one segment of user text
// with a mode hint, a style and glossary terms (ported from crates/core/src/mt.rs).

import { detectLang, isChineseCode, isNonLatin, promptLanguageName } from './languages';

export const TRANSLATION_MODES = ['standard', 'literal', 'fluent'] as const;
export type TranslationMode = (typeof TRANSLATION_MODES)[number];

export const MODE_HINTS: Record<TranslationMode, string> = {
  standard: '',
  literal: '翻译要求：直译，忠实于原文的措辞与句式，不意译、不增删内容。',
  fluent: '翻译要求：译文流畅自然，符合目标语言的表达习惯，可适度意译。',
};

export function isTranslationMode(value: unknown): value is TranslationMode {
  return typeof value === 'string' && (TRANSLATION_MODES as readonly string[]).includes(value);
}

export interface GlossaryPair {
  src: string;
  dst: string;
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface PromptOptions {
  /** A language code, or 'auto' to detect it from the text. */
  from: string;
  to: string;
  mode: TranslationMode;
  stylePrompt: string;
}

/** One translation segment is cut to this many UTF-16 units. */
export const MAX_CHUNK = 1000;
/** Glossary terms attached to one request. */
export const MAX_GLOSSARY_TERMS = 30;

const WORDY = /^[a-z0-9][a-z0-9 .'-]*$/;
const isAsciiWordChar = (char: string | undefined) => char !== undefined && /[a-z0-9]/.test(char);

/** Glossary entries whose source term occurs in `text`; ASCII terms must match whole words. Longest first. */
export function pickGlossary(entries: readonly GlossaryPair[], text: string, max = MAX_GLOSSARY_TERMS): GlossaryPair[] {
  if (!entries.length) return [];
  const lower = text.toLowerCase();
  const hits: GlossaryPair[] = [];
  for (const entry of entries) {
    const key = entry.src.toLowerCase();
    if (!key) continue;
    let index = lower.indexOf(key);
    if (index < 0) continue;
    if (WORDY.test(key)) {
      let whole = false;
      while (index >= 0) {
        if (!isAsciiWordChar(lower[index - 1]) && !isAsciiWordChar(lower[index + key.length])) {
          whole = true;
          break;
        }
        index = lower.indexOf(key, index + 1);
      }
      if (!whole) continue;
    }
    hits.push(entry);
  }
  return hits.sort((a, b) => b.src.length - a.src.length).slice(0, max);
}

export function buildMessages(text: string, options: PromptOptions, entries: readonly GlossaryPair[]): ChatMessage[] {
  const from = options.from === 'auto' || !options.from ? detectLang(text) : options.from;
  const chinese = isChineseCode(from) || isChineseCode(options.to);
  const instruction = chinese
    ? `把下面的文本翻译成${promptLanguageName(options.to, true)}，不要额外解释。\n\n${text}`
    : `Translate the following segment into ${promptLanguageName(options.to, false)}, without additional explanation.\n\n${text}`;
  const glossary = entries.length
    ? `参考下面的翻译：\n${entries.map((entry) => `${entry.src} 翻译成 ${entry.dst}`).join('\n')}\n\n`
    : '';
  const style = options.stylePrompt ? `翻译风格要求：${options.stylePrompt}` : '';
  const system = [MODE_HINTS[options.mode], style].filter(Boolean).join('\n');
  return [
    ...(system ? [{ role: 'system' as const, content: system }] : []),
    { role: 'user', content: `${glossary}${instruction}` },
  ];
}

/** Languages written without spaces between sentences. */
export function joinsWithoutSpace(to: string): boolean {
  return to === 'zh' || to === 'zh-Hant' || to === 'yue' || to === 'ja';
}

export type PreparedLine =
  | { kind: 'pass'; raw: string }
  | { kind: 'translate'; lead: string; chunks: string[] };

/** Blank lines, symbol-only lines and text already in a non-Latin target language are kept as they are. */
export function prepareLines(text: string, from: string, to: string): PreparedLine[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map((raw): PreparedLine => {
    const body = raw.trim();
    const lead = /^[ \t\u3000]*/.exec(raw)![0];
    if (!body || !/\p{L}/u.test(body) || from === to) return { kind: 'pass', raw };
    if (from === 'auto' || !from) {
      const detected = detectLang(body);
      if (detected === to && isNonLatin(detected)) return { kind: 'pass', raw };
    }
    return { kind: 'translate', lead, chunks: splitLong(body, MAX_CHUNK) };
  });
}

function splitUtf16(value: string, max: number): [string, string] {
  let end = max;
  // Never cut a surrogate pair in half.
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return [value.slice(0, end), value.slice(end)];
}

/** Cuts a long line at sentence ends into pieces of at most `max` UTF-16 units. */
export function splitLong(line: string, max: number): string[] {
  if (line.length <= max) return [line];
  const sentences = line.match(/[^。！？.!?；;]+[。！？.!?；;]*["”’)」』]*\s*/gu) ?? [line];
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (let sentence of sentences) {
    while (sentence.length > max) {
      flush();
      const [head, rest] = splitUtf16(sentence, max);
      chunks.push(head);
      sentence = rest;
    }
    if (current.length + sentence.length > max) flush();
    current += sentence;
  }
  flush();
  return chunks;
}
