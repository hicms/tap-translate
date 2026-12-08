// Read-aloud through the browser's speech synthesis.

const LANG_TAGS: Record<string, string> = {
  zh: 'zh-CN', 'zh-Hant': 'zh-TW', yue: 'zh-HK', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', fr: 'fr-FR', de: 'de-DE',
  es: 'es-ES', ru: 'ru-RU', pt: 'pt-PT', it: 'it-IT', ar: 'ar-SA', th: 'th-TH', vi: 'vi-VN', id: 'id-ID',
  ms: 'ms-MY', tr: 'tr-TR', pl: 'pl-PL', nl: 'nl-NL', cs: 'cs-CZ', uk: 'uk-UA', hi: 'hi-IN', bn: 'bn-BD',
  ta: 'ta-IN', te: 'te-IN', mr: 'mr-IN', gu: 'gu-IN', ur: 'ur-PK', fa: 'fa-IR', he: 'he-IL', tl: 'fil-PH',
  km: 'km-KH', my: 'my-MM', kk: 'kk-KZ', mn: 'mn-MN',
};

const MAX_UTTERANCE = 180;

export const isSpeechSupported = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

// Starting or stopping playback invalidates every callback of the previous one.
let generation = 0;

export function stopSpeaking(): void {
  generation++;
  if (isSpeechSupported()) window.speechSynthesis.cancel();
}

/** Engines drop long utterances, so the text is read in sentence-sized pieces. */
export function speechChunks(text: string, max = MAX_UTTERANCE): string[] {
  const sentences = text.match(/[^。！？；!?;\n.]+[。！？；!?;\n.]*/g) ?? [text];
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && (current + sentence).length > max) {
      pieces.push(current);
      current = '';
    }
    current += sentence;
    while (current.length > max) {
      pieces.push(current.slice(0, max));
      current = current.slice(max);
    }
  }
  if (current.trim()) pieces.push(current);
  return pieces.filter((piece) => piece.trim());
}

/** `onEnd(true)` reports a failure; it is not called once another playback has started. */
export function speak(text: string, lang: string, onEnd: (failed?: boolean) => void): void {
  if (!isSpeechSupported()) {
    onEnd(true);
    return;
  }
  stopSpeaking();
  const mine = generation;
  const tag = LANG_TAGS[lang] ?? lang;
  const prefix = tag.slice(0, 2).toLowerCase();
  const voice = window.speechSynthesis.getVoices().find((item) => item.lang.replace('_', '-').toLowerCase().startsWith(prefix));
  const pieces = speechChunks(text);
  if (pieces.length === 0) {
    onEnd();
    return;
  }
  pieces.forEach((piece, index) => {
    const utterance = new SpeechSynthesisUtterance(piece);
    utterance.lang = tag;
    if (voice) utterance.voice = voice;
    if (index === pieces.length - 1) utterance.onend = () => generation === mine && onEnd();
    utterance.onerror = (event) => {
      if (generation !== mine) return;
      generation++;
      onEnd(event.error !== 'canceled' && event.error !== 'interrupted');
    };
    window.speechSynthesis.speak(utterance);
  });
}
