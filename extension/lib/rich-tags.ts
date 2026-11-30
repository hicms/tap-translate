import type { RichMeta, RichTagLayout, TargetLang } from './types';
import { hasTranslationText, isUntranslatedSentence } from './translation-result';

/** One placeholder tag: `<t1>`, `</t1>` or the separator `<t2/>`. */
export const RICH_TAG = /<\/?t\d+\/?>/gu;
export const HAS_RICH_TAG = /<\/?t\d+\/?>/u;

/**
 * Split a tagged translation back into one string per slot. Returns undefined
 * when the model changed the tag sequence or wrote text where the source had
 * no slot, so the caller can fall back to per-slot translation.
 */
export function decodeTagged(layout: RichTagLayout, translation: string): string[] | undefined {
  const found = translation.match(RICH_TAG) ?? [];
  if (found.length !== layout.markers.length || found.some((tag, i) => tag !== layout.markers[i])) return undefined;
  const slots: string[] = [];
  const segments = translation.split(RICH_TAG);
  for (let i = 0; i < segments.length; i++) {
    const text = segments[i]!.replace(/\s+/gu, ' ').trim();
    if (layout.gaps[i]) slots.push(text);
    else if (text) return undefined;
  }
  return slots;
}

/** Decoded slots, or undefined when the translation is unusable or still the source paragraph. */
export function resolveTagged(rich: RichMeta, translation: string, targetLang: TargetLang): string[] | undefined {
  const slots = rich.tags && decodeTagged(rich.tags, translation);
  if (!slots || slots.length !== rich.slots.length) return undefined;
  const joined = slots.join(' ');
  if (!hasTranslationText(joined) || isUntranslatedSentence(rich.slots.join(' '), joined, targetLang)) return undefined;
  return slots;
}
