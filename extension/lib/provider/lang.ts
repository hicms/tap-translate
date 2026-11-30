import type { TargetLang } from '../types';

// Zero-dependency script detection. We only skip translation when the source
// script is UNAMBIGUOUSLY the target's script (Han→zh, no kana). Latin
// targets (en/es/fr) share a script and cannot be told apart safely, so we
// never skip those — avoiding false negatives that would leave text untranslated.
// Cyrillic→ru was dropped for the same reason: Ukrainian/Bulgarian text is
// all-Cyrillic and would be mis-skipped.

const HAN = /\p{Script=Han}/u;
const KANA = /\p{Script=Hiragana}|\p{Script=Katakana}/u;
const LETTER = /\p{L}/u;
const LATIN = /\p{Script=Latin}/u;
const TARGET_SCRIPT: Record<TargetLang, RegExp> = {
  'zh-CN': HAN,
  en: LATIN,
  es: LATIN,
  fr: LATIN,
  ru: /\p{Script=Cyrillic}/u,
};
const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });
const VERBATIM = /`[^`]*`|\{[^{}]*\}|(?:https?:\/\/|www\.)\S+/gu;
/** One whitespace-free token joined by - _ / . @ : (slug, path, package, address) is a name, not prose. */
const IDENTIFIER = /^(?=\S+$)\S*[\p{L}\p{N}][-_/.@:][\p{L}\p{N}]\S*$/u;
const TITLE_WORD = /^\p{Lu}\p{Ll}[\p{Ll}\p{M}]*$/u;

function scriptRatio(text: string, re: RegExp): number {
  let letters = 0;
  let hits = 0;
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    letters++;
    if (re.test(ch)) hits++;
  }
  return letters === 0 ? 0 : hits / letters;
}

/** True when text is already overwhelmingly in the target's own script. */
export function isLikelyAlreadyTarget(text: string, targetLang: TargetLang): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (targetLang === 'zh-CN') {
    // Japanese mixes Han with kana; a Han-only ratio would mis-skip it.
    if (KANA.test(trimmed)) return false;
    return scriptRatio(trimmed, HAN) >= 0.5;
  }
  return false;
}

/** Script evidence for a repair that started with confidently foreign prose. */
export function hasTargetScript(text: string, targetLang: TargetLang): boolean {
  const prose = text.replace(VERBATIM, ' ');
  return TARGET_SCRIPT[targetLang].test(prose) && !(targetLang === 'zh-CN' && KANA.test(prose));
}

/** Use clear cross-script evidence and leave short labels or standalone names alone. */
export function isLikelyForeignSentence(text: string, targetLang: TargetLang): boolean {
  if (hasTargetScript(text, targetLang)) return false;
  if (IDENTIFIER.test(text.trim())) return false;
  const prose = text.replace(VERBATIM, ' ');
  const punctuated = /[.!?。！？]\s*$/u.test(prose);
  const minWords = punctuated ? 2 : 4;
  let words = 0;
  let hasNonTitleWord = false;
  for (const { segment, isWordLike } of WORDS.segment(prose)) {
    if (!isWordLike || !LETTER.test(segment)) continue;
    hasNonTitleWord ||= !TITLE_WORD.test(segment);
    if (++words >= minWords && (punctuated || hasNonTitleWord)) return true;
  }
  return false;
}
