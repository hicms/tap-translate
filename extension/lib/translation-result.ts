import { isLikelyForeignSentence } from './provider/lang';
import type { TargetLang } from './types';

/** Whitespace and invisible formatting characters alone are not a translation. */
export function hasTranslationText(value: unknown): value is string {
  return typeof value === 'string'
    && value.replace(/[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]/gu, '').length > 0;
}

export function normalizeComparableText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

export function isUntranslatedSentence(source: string, translation: string, targetLang: TargetLang): boolean {
  return normalizeComparableText(source) === normalizeComparableText(translation)
    && isLikelyForeignSentence(source, targetLang);
}
