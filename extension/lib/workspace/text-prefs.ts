// The text page remembers its last choices between visits.

import { isLanguageCode } from './languages';
import { isTranslationMode, type TranslationMode } from './prompt';

export const MAX_COMPARE_ENGINES = 4;
const STORAGE_KEY = 'tap-translate.workspace.text';

export interface TextPrefs {
  from: string;
  to: string;
  /** Engine key of the single-model view. */
  engine: string;
  isCompare: boolean;
  /** Engine keys of the side-by-side view. */
  compare: string[];
  mode: TranslationMode;
  styleId: string;
  glossaryId: string;
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

/** Settings use `zh-CN`; the workspace language table calls Simplified Chinese `zh`. */
export function workspaceTarget(targetLang: string): string {
  const code = targetLang === 'zh-CN' ? 'zh' : targetLang;
  return isLanguageCode(code) ? code : 'en';
}

function text(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export function defaultTextPrefs(targetLang: string): TextPrefs {
  return {
    from: 'auto',
    to: workspaceTarget(targetLang),
    engine: '',
    isCompare: false,
    compare: [],
    mode: 'standard',
    styleId: '',
    glossaryId: '',
  };
}

export function loadTextPrefs(targetLang: string, storage: ReadableStorage = localStorage): TextPrefs {
  const defaults = defaultTextPrefs(targetLang);
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
  } catch {
    // Unreadable or missing preferences fall back to the defaults.
  }
  const from = text(saved.from, 20);
  const to = text(saved.to, 20);
  return {
    from: from === 'auto' || isLanguageCode(from) ? from : defaults.from,
    to: isLanguageCode(to) ? to : defaults.to,
    engine: text(saved.engine),
    isCompare: saved.isCompare === true,
    compare: Array.isArray(saved.compare)
      ? saved.compare.filter((key): key is string => typeof key === 'string').slice(0, MAX_COMPARE_ENGINES)
      : [],
    mode: isTranslationMode(saved.mode) ? saved.mode : defaults.mode,
    styleId: text(saved.styleId),
    glossaryId: text(saved.glossaryId),
  };
}

export function saveTextPrefs(prefs: TextPrefs, storage: WritableStorage = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // A full or blocked storage only loses the convenience of remembering.
  }
}
