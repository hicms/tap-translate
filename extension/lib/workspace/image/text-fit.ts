// Fits a translation into the box the original text occupied: wraps it (breaking between CJK characters and keeping
// closing punctuation off line starts) and finds the largest font size that fits.

export type Measure = (text: string, fontSize: number) => number;

const CJK_CLASS = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f\\uac00-\\ud7af\\u3040-\\u30ff';
const CJK = new RegExp(`[${CJK_CLASS}]`);
const RTL = /[\u0590-\u08ff]/;
const TOKEN = new RegExp(`\\s+|[${CJK_CLASS}]|[^\\s${CJK_CLASS}]+`, 'g');
const NO_LINE_START = '，。、；：！？）】」』》〉”’,.;:!?)]}%…—';
const NO_LINE_END = '（【「『《〈“‘([{';

export const isCjk = (char: string): boolean => CJK.test(char);

/** Mostly right-to-left letters (Arabic, Hebrew, ...). */
export function isRtlText(text: string): boolean {
  let rtl = 0;
  let letters = 0;
  for (const char of text) {
    if (RTL.test(char)) rtl += 1;
    if (/\p{L}/u.test(char)) letters += 1;
  }
  return letters > 0 && rtl / letters > 0.5;
}

/** Greedy word wrap that splits over-long words character by character. */
export function wrapText(text: string, maxWidth: number, fontSize: number, measure: Measure): string[] {
  const out: string[] = [];
  const fits = (value: string) => measure(value.trimEnd(), fontSize) <= maxWidth;
  for (const paragraph of text.split(/\r?\n/)) {
    const tokens = paragraph.match(TOKEN) ?? [];
    let line = '';
    const push = () => {
      out.push(line.trimEnd());
      line = '';
    };
    for (const token of tokens) {
      if (/^\s+$/.test(token)) {
        if (line) line += ' ';
        continue;
      }
      if (fits(line + token)) {
        line += token;
        continue;
      }
      if (line && token.length === 1 && NO_LINE_START.includes(token)) {
        line += token;
        continue;
      }
      if (line.trim()) {
        let carry = '';
        const trimmed = line.trimEnd();
        const last = trimmed.slice(-1);
        if (NO_LINE_END.includes(last) && trimmed.length > 1) {
          line = trimmed.slice(0, -1);
          carry = last;
        }
        push();
        line = carry;
      }
      if (fits(line + token)) {
        line += token;
        continue;
      }
      for (const char of token) {
        if (line && !fits(line + char)) push();
        line += char;
      }
    }
    if (line.trim() || out.length === 0 || tokens.length === 0) push();
  }
  return out.length ? out : [''];
}

export interface FitResult {
  fontSize: number;
  lines: string[];
  lineHeight: number;
  /** Total height of the lines; larger than the box when even the smallest font does not fit. */
  neededHeight: number;
  overflow: boolean;
}

export function fitText(options: {
  text: string;
  boxW: number;
  boxH: number;
  measure: Measure;
  minFont?: number;
  maxFont?: number;
  lineHeight?: number;
}): FitResult {
  const { text, boxW, boxH, measure } = options;
  const lineHeight = options.lineHeight ?? 1.25;
  const minFont = Math.max(4, Math.floor(options.minFont ?? 8));
  const maxFont = Math.max(minFont, Math.floor(options.maxFont ?? boxH));
  const attempt = (size: number) => {
    const lines = wrapText(text, boxW, size, measure);
    const widest = Math.max(...lines.map((line) => measure(line, size)));
    const height = lines.length * size * lineHeight;
    return { lines, height, ok: height <= boxH && widest <= boxW + 0.5 };
  };
  let low = minFont;
  let high = maxFont;
  let best: { size: number; lines: string[]; height: number } | null = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const result = attempt(mid);
    if (result.ok) {
      best = { size: mid, lines: result.lines, height: result.height };
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best) return { fontSize: best.size, lines: best.lines, lineHeight, neededHeight: best.height, overflow: false };
  const smallest = attempt(minFont);
  return { fontSize: minFont, lines: smallest.lines, lineHeight, neededHeight: smallest.height, overflow: true };
}

/** A guess at the original font size from how much text filled the box. */
export function estimateSourceFontSize(src: string, w: number, h: number): number {
  let em = 0;
  for (const char of src) em += isCjk(char) ? 1 : /\s/.test(char) ? 0.3 : 0.55;
  if (em <= 0) return h;
  return Math.sqrt((0.85 * w * h) / (em * 1.2));
}
