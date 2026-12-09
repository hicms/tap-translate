// Turns the text lines the OCR finds into blocks worth translating: lines stacked on top of each other
// with a similar height and alignment are one paragraph, and noise is dropped.

import type { OcrLine } from '../ocr/engine';

export interface TextBlock {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0..100 */
  confidence: number;
  lineCount: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CJK_CLASS = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f\\uac00-\\ud7af\\u3040-\\u30ff';
const CJK = new RegExp(`[${CJK_CLASS}]`);
const CJK_GAP = new RegExp(`([${CJK_CLASS}])[ \\t]+(?=[${CJK_CLASS}])`, 'g');
const CJK_BEFORE_PUNCT = new RegExp(`([${CJK_CLASS}])\\s+(?=[^\\p{L}\\p{N}\\s])`, 'gu');
const PUNCT_BEFORE_CJK = new RegExp(`([^\\p{L}\\p{N}\\s])\\s+(?=[${CJK_CLASS}])`, 'gu');

/** The recognizer puts spaces between CJK characters and around punctuation; neither belongs in the text. */
export const cleanLineText = (text: string): string => (
  text.replace(/\s+/g, ' ').trim().replace(CJK_GAP, '$1').replace(CJK_BEFORE_PUNCT, '$1').replace(PUNCT_BEFORE_CJK, '$1')
);

export const meaningfulCount = (text: string): number => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

function joinText(a: string, b: string): string {
  if (/[a-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  if (CJK.test(a.slice(-1)) || CJK.test(b[0]!)) return a + b;
  return `${a} ${b}`;
}

interface Group {
  lines: OcrLine[];
  box: Box;
}

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Whether `line` continues the group whose last line is `last`, and the gap between them when it does. */
function continuation(last: Box, line: Box): number | null {
  const hMin = Math.min(last.h, line.h);
  const hMax = Math.max(last.h, line.h);
  if (hMin / hMax < 0.62) return null;
  const gap = line.y - (last.y + last.h);
  if (gap < -0.25 * hMax || gap > 0.9 * hMax) return null;
  if (line.y + line.h / 2 <= last.y + last.h) return null;
  const overlap = Math.min(last.x + last.w, line.x + line.w) - Math.max(last.x, line.x);
  if (overlap < 0.3 * Math.min(last.w, line.w)) return null;
  const leftAligned = Math.abs(line.x - last.x) <= 2 * hMax;
  const centered = Math.abs(line.x + line.w / 2 - (last.x + last.w / 2)) <= 1.2 * hMax;
  return leftAligned || centered ? gap : null;
}

export function groupLines(input: readonly OcrLine[], options: { minConfidence?: number } = {}): TextBlock[] {
  const minConfidence = options.minConfidence ?? 50;
  const lines = input
    .map((line) => ({ ...line, text: cleanLineText(line.text) }))
    .filter((line) => line.confidence >= minConfidence && meaningfulCount(line.text) >= 1 && line.w > 0 && line.h > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const groups: Group[] = [];
  for (const line of lines) {
    let best: Group | null = null;
    let bestGap = Infinity;
    for (const group of groups) {
      const gap = continuation(group.lines[group.lines.length - 1]!, line);
      if (gap !== null && gap < bestGap) {
        bestGap = gap;
        best = group;
      }
    }
    if (best) {
      best.lines.push(line);
      best.box = union(best.box, line);
    } else {
      groups.push({ lines: [line], box: { x: line.x, y: line.y, w: line.w, h: line.h } });
    }
  }

  return groups
    .map((group): TextBlock => {
      const text = group.lines.map((line) => line.text).reduce(joinText);
      const weight = group.lines.reduce((sum, line) => sum + Math.max(1, line.text.length), 0);
      const confidence = group.lines.reduce((sum, line) => sum + line.confidence * Math.max(1, line.text.length), 0) / weight;
      return { text, ...group.box, confidence, lineCount: group.lines.length };
    })
    .filter((block) => meaningfulCount(block.text) >= 2)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}
